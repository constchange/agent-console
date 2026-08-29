import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConsoleCore, recoveryBindingScanAttempts } from '../core/console-core'
import type { CoreRemoteComponents } from '../core/remote/core-remote-manager'
import type { RemoteCoreActions } from '../core/remote/request-router'
import { resolveCorePaths } from '../core/paths'
import { createDefaultState, StateStore, stateRevision } from '../core/services/state-store'
import {
  CORE_PROTOCOL_VERSION,
  CORE_RPC_ERROR,
  type CoreBootstrapResult,
  type CoreConfigResult,
  type CoreCreatedAgent,
} from '../shared/core-protocol'
import type { ConsoleState, CoreHealth } from '../shared/types'

const directories: string[] = []
const context = { connectionId: 'test', channel: 'desktop' as const, client: { name: 'test', version: '0.5.0' } }
const gatewayContext = { connectionId: 'gateway-test', channel: 'gateway' as const, client: { name: 'gateway', version: '0.5.0' } }

async function temporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-console-core-integration-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })))
})

describe('ConsoleCore migration and ownership', () => {
  it('never performs a long recovery wait for an unchanged existing tmux session', () => {
    expect(recoveryBindingScanAttempts('exists')).toBe(1)
    expect(recoveryBindingScanAttempts('recovery-started')).toBe(3)
    expect(recoveryBindingScanAttempts('restarted')).toBe(3)
  })

  it('creates only a fixed AI CLI in a new unique tmux session and rejects collisions', async () => {
    const directory = await temporaryDirectory()
    const createdSessions: string[] = []
    const core = new ConsoleCore(directory, '0.6.14', {
      remote: { environment: {} },
      commandExists: async (command) => command === 'tmux' || command === 'codex',
      loginShellCommandExists: async () => false,
      sessions: {
        listTmuxSessionNames: async () => new Set(['release-review']),
        createNewTmuxSession: async (agent, options) => {
          options?.beforeCreate?.()
          createdSessions.push(agent.tmuxSession)
          return { ok: true, action: 'created', message: 'Started.' }
        },
        ensureTmuxSession: async () => ({ ok: true, action: 'exists', message: 'Running.' }),
      },
    })
    await core.start()
    try {
      const bootstrap = await core.handle('core.bootstrap', undefined, context) as CoreBootstrapResult
      const project = bootstrap.state.projects[0]
      const initialAgentCount = bootstrap.state.agents.length
      const created = await core.handle('agent.create', {
        expectedRevision: bootstrap.stateRevision,
        input: {
          projectId: project.id,
          name: 'Release Review',
          cli: 'codex',
          tmuxSession: '',
          cwd: directory,
          goal: 'Verify the release',
          note: 'Created by the isolated Core test',
          autoStart: true,
        },
      }, context) as CoreCreatedAgent

      expect(createdSessions).toEqual(['release-review-2'])
      expect(created.agent).toMatchObject({
        projectId: project.id,
        name: 'Release Review',
        kind: 'codex',
        command: 'codex',
        tmuxSession: 'release-review-2',
        cwd: directory,
        autoStart: true,
      })
      expect(created.state.agents).toContainEqual(created.agent)
      expect(created.mobileAccessGranted).toBe(true)

      await expect(core.handle('agent.create', {
        expectedRevision: created.stateRevision,
        input: {
          projectId: project.id,
          name: 'Unsafe collision',
          cli: 'codex',
          tmuxSession: 'release-review',
          cwd: directory,
          goal: '',
          note: '',
          autoStart: true,
        },
      }, context)).rejects.toMatchObject({ code: CORE_RPC_ERROR.CONFLICT })
      expect(createdSessions).toEqual(['release-review-2'])

      await expect(core.handle('agent.create', {
        expectedRevision: created.stateRevision,
        input: {
          projectId: project.id,
          name: 'Arbitrary command attempt',
          cli: 'bash',
          tmuxSession: '',
          cwd: directory,
          goal: '',
          note: '',
          autoStart: true,
        },
      }, context)).rejects.toMatchObject({ code: CORE_RPC_ERROR.INVALID_PARAMS })
      expect((await core.handle('config.get', undefined, context) as CoreConfigResult).state.agents)
        .toHaveLength(initialAgentCount + 1)
    } finally {
      await core.stop()
    }
  })

  it('verifies and launches an explicitly requested provider UUID when creating an Agent', async () => {
    const directory = await temporaryDirectory()
    const sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    let launchBinding: { agentId: string; provider: string; sessionId: string } | null = null
    const core = new ConsoleCore(directory, '0.6.25', {
      remote: { environment: {} },
      commandExists: async (command) => command === 'tmux' || command === 'codex',
      loginShellCommandExists: async () => false,
      sessionRecovery: {
        resolve: async () => null,
        resolveExact: async (provider, requested) => provider === 'codex' && requested === sessionId
          ? { provider, sessionId: requested, matchedBy: 'local-history' }
          : null,
      },
      sessions: {
        listTmuxSessionNames: async () => new Set(),
        createNewTmuxSession: async (_agent, options) => {
          launchBinding = options?.recoveryBinding ?? null
          options?.beforeCreate?.()
          return { ok: true, action: 'recovery-started', message: 'Resuming.' }
        },
        ensureTmuxSession: async () => ({ ok: true, action: 'exists', message: 'Running.' }),
      },
    })
    await core.start()
    try {
      const bootstrap = await core.handle('core.bootstrap', undefined, context) as CoreBootstrapResult
      const created = await core.handle('agent.create', {
        input: {
          projectId: bootstrap.state.projects[0].id,
          name: 'Restored lesson',
          cli: 'codex',
          tmuxSession: 'restored-lesson',
          cwd: directory,
          goal: '',
          note: '',
          recoverySessionId: sessionId,
          autoStart: true,
        },
      }, context) as CoreCreatedAgent
      expect(created.preparation.action).toBe('recovery-started')
      expect(launchBinding).toEqual({
        agentId: created.agent.id,
        provider: 'codex',
        sessionId,
        observedAt: expect.any(String),
      })
    } finally {
      await core.stop()
    }
  })

  it('persists remote name edits and removes only the Agent record without touching its tmux session', async () => {
    const directory = await temporaryDirectory()
    let actions: RemoteCoreActions | null = null
    const controlStatus = {
      auth: {
        phase: 'signed_in',
        userId: '33333333-3333-4333-8333-333333333333',
        email: 'owner@example.test',
        emailConfirmed: true,
        sessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        remoteAllowed: true,
        message: 'Signed in.',
      },
      workstation: null,
      devices: [],
      pendingPairings: [],
    }
    const components = {
      control: {
        initialize: async () => controlStatus,
        status: () => controlStatus,
        subscribe: () => () => undefined,
      },
      router: {
        handle: async () => ({ status: 404, body: {} }),
        openStream: async () => ({ streamId: 'unused', expiresAt: new Date().toISOString() }),
        pollStream: async () => ({ closed: true, currentSeq: 0, events: [] }),
        closeStream: () => false,
        closeConnectionStreams: () => undefined,
        close: () => undefined,
      },
      hasPendingAgentSync: () => false,
      close: async () => undefined,
    } as unknown as CoreRemoteComponents
    const core = new ConsoleCore(directory, '0.6.23', {
      remote: {
        environment: {
          AGENT_CONSOLE_REMOTE_ARMED: '1',
          AGENT_CONSOLE_SUPABASE_URL: 'https://project.supabase.co',
          AGENT_CONSOLE_SUPABASE_PUBLISHABLE_KEY: `sb_publishable_${'a'.repeat(32)}`,
          AGENT_CONSOLE_PUBLIC_BASE_URL: 'https://remote.example.test',
          AGENT_CONSOLE_GATEWAY_LOCAL_HOST: '127.0.0.1',
          AGENT_CONSOLE_GATEWAY_LOCAL_PORT: '43127',
        },
        componentFactory: (input) => {
          actions = input.actions
          return components
        },
      },
      sessions: {
        listTmuxSessionNames: async () => { throw new Error('must not inspect tmux') },
        createNewTmuxSession: async () => { throw new Error('must not create tmux') },
        ensureTmuxSession: async () => { throw new Error('must not focus or stop tmux') },
      },
    })
    await core.start()
    try {
      const bootstrap = await core.handle('core.bootstrap', undefined, context) as CoreBootstrapResult
      const original = bootstrap.state.agents[0]
      expect(actions).not.toBeNull()
      let guards = 0
      const updated = await actions!.updateAgent(original.id, {
        name: 'Phone Reviewer',
        displayName: 'Reviewer terminal title',
      }, () => { guards += 1 })
      expect(updated).toEqual({
        agentId: original.id,
        name: 'Phone Reviewer',
        displayName: 'Reviewer terminal title',
      })
      const afterUpdate = await core.handle('config.get', undefined, context) as CoreConfigResult
      expect(afterUpdate.state.agents.find((agent) => agent.id === original.id)).toMatchObject({
        name: 'Phone Reviewer',
        terminalTitle: 'Reviewer terminal title',
        tmuxSession: original.tmuxSession,
      })

      const removed = await actions!.removeAgent(original.id, () => { guards += 1 })
      expect(removed).toEqual({
        agentId: original.id,
        name: 'Phone Reviewer',
        removed: true,
        processPreserved: true,
      })
      const afterRemove = await core.handle('config.get', undefined, context) as CoreConfigResult
      expect(afterRemove.state.agents.some((agent) => agent.id === original.id)).toBe(false)
      expect(guards).toBe(2)
    } finally {
      await core.stop()
    }
  })

  it('preserves the existing v0.3 state, creates a one-time checkpoint and rejects stale writers', async () => {
    const directory = await temporaryDirectory()
    const existing = createDefaultState()
    existing.projects[0] = { ...existing.projects[0], name: 'Existing Product' }
    existing.settings = { ...existing.settings, theme: 'forest-studio', fontSizePx: 32 }
    const originalStore = new StateStore(directory)
    await originalStore.load()
    await originalStore.save(existing)
    await originalStore.flush()

    // Do not inherit a developer workstation's armed Mobile Remote variables;
    // this case verifies the deliberately unconfigured Core state.
    const core = new ConsoleCore(directory, '0.4.0', { remote: { environment: {} } })
    await core.start()
    try {
      const bootstrap = await core.handle('core.bootstrap', undefined, context) as CoreBootstrapResult
      expect(bootstrap.state.projects[0].name).toBe('Existing Product')
      expect(bootstrap.state.settings).toMatchObject({ theme: 'forest-studio', fontSizePx: 32 })
      expect(bootstrap.stateRevision).toBe(stateRevision(existing))
      expect(bootstrap.health).toMatchObject({ appVersion: '0.4.0', transport: 'unix', tcpListening: false })

      const updated: ConsoleState = structuredClone(bootstrap.state)
      updated.projects[0].name = 'Saved by Core'
      const committed = await core.handle('config.commit', {
        expectedRevision: bootstrap.stateRevision,
        state: updated,
      }, context) as CoreConfigResult
      expect(committed.state.projects[0].name).toBe('Saved by Core')

      await expect(core.handle('config.commit', {
        expectedRevision: bootstrap.stateRevision,
        state: existing,
      }, context)).rejects.toMatchObject({ code: CORE_RPC_ERROR.STALE_STATE })

      const health = await core.handle('core.health', undefined, context) as CoreHealth
      expect(health.stateRevision).toBe(committed.stateRevision)
      await expect(core.handle('remote.health', undefined, context)).rejects.toMatchObject({
        code: CORE_RPC_ERROR.FORBIDDEN_CHANNEL,
      })
      await expect(core.handle('config.get', undefined, gatewayContext)).rejects.toMatchObject({
        code: CORE_RPC_ERROR.FORBIDDEN_CHANNEL,
      })
      await expect(core.handle('remote.health', undefined, gatewayContext)).resolves.toMatchObject({
        online: true,
        protocolVersion: CORE_PROTOCOL_VERSION,
      })
      await expect(core.handle('remote.settings.get', undefined, context)).resolves.toMatchObject({
        phase: 'unconfigured',
        capabilities: { canRemoveWorkstation: false },
      })
      await expect(core.handle('remote.settings.get', undefined, gatewayContext)).rejects.toMatchObject({
        code: CORE_RPC_ERROR.FORBIDDEN_CHANNEL,
      })
    } finally {
      await core.stop()
    }

    const primary = JSON.parse(await fs.readFile(path.join(directory, 'mission-control-state.json'), 'utf8')) as ConsoleState
    const checkpoint = JSON.parse(await fs.readFile(path.join(directory, 'mission-control-state.pre-core-v0.4.json'), 'utf8')) as ConsoleState
    expect(primary.projects[0].name).toBe('Saved by Core')
    expect(checkpoint.projects[0].name).toBe('Existing Product')
    expect((await fs.stat(directory)).mode & 0o777).toBe(0o700)
    expect((await fs.stat(path.join(directory, 'console-core.sqlite'))).mode & 0o777).toBe(0o600)
  })

  it('uses the login runtime directory and never defines a TCP endpoint', async () => {
    const paths = resolveCorePaths('/home/test/.config/agent-console', '/run/user/1000')
    expect(paths.desktopSocketPath).toBe('/run/user/1000/agent-console/desktop/core.sock')
    expect(paths.gatewaySocketPath).toBe('/run/user/1000/agent-console/gateway/core.sock')
    expect(Object.values(paths).some((value) => /(?:^|:)\d{2,5}$/.test(value))).toBe(false)

    const fallback = resolveCorePaths('/home/test/.config/agent-console', 'relative-runtime')
    expect(fallback.desktopSocketPath).toBe('/home/test/.config/agent-console/runtime/desktop/core.sock')
    expect(fallback.gatewaySocketPath).toBe('/home/test/.config/agent-console/runtime/gateway/core.sock')
  })
})
