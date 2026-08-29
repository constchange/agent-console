import { describe, expect, it, vi } from 'vitest'
import { SessionManager, type SessionManagerDependencies } from '../core/services/session-manager'
import type { PersistedSessionRecoveryBinding } from '../core/services/task-ledger'
import type { AgentConfig } from '../shared/types'

function agent(kind: AgentConfig['kind'] = 'codex'): AgentConfig {
  return {
    id: `agent-${kind}`,
    projectId: 'project-1',
    name: `${kind} worker`,
    emoji: '',
    color: '#123456',
    kind,
    terminalTitle: `${kind} worker`,
    terminalApp: 'auto',
    tmuxSession: `session-${kind}`,
    command: `${kind} --unsafe-original-option`,
    cwd: '/workspace/project',
    note: '',
    goal: '',
    matchPattern: '',
    logPath: '',
    autoStart: true,
    order: 0,
    pid: null,
    statusOverride: null,
  }
}

function binding(
  target: AgentConfig,
  provider: PersistedSessionRecoveryBinding['provider'],
): PersistedSessionRecoveryBinding {
  return {
    agentId: target.id,
    provider,
    sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    observedAt: '2026-08-18T12:00:00.000Z',
  }
}

function dependencies(sessionExists = false) {
  let exists = sessionExists
  const calls: Array<{ executable: string; args: string[] }> = []
  const value: SessionManagerDependencies = {
    commandExists: vi.fn(async () => true),
    execFile: vi.fn(async (executable, args) => {
      calls.push({ executable, args: [...args] })
      if (executable === 'tmux' && args[0] === 'has-session') {
        if (!exists) throw new Error('missing')
        return { stdout: '', stderr: '' }
      }
      if (executable === 'tmux' && args[0] === 'new-session') exists = true
      return { stdout: '', stderr: '' }
    }),
    shell: () => '/bin/bash',
  }
  return { value, calls }
}

describe('SessionManager recovery', () => {
  it('lists exact safe tmux names and ignores malformed output', async () => {
    const fake = dependencies(false)
    vi.mocked(fake.value.execFile).mockResolvedValueOnce({
      stdout: 'codex-main\nrelease.review\nbad name\n=unsafe\n',
      stderr: '',
    })

    await expect(new SessionManager(fake.value).listTmuxSessionNames())
      .resolves.toEqual(new Set(['codex-main', 'release.review']))
  })

  it('creates a detached fixed-command tmux without adopting another session', async () => {
    const target = { ...agent(), command: 'codex' }
    const fake = dependencies(false)
    const beforeCreate = vi.fn()

    await expect(new SessionManager(fake.value).createNewTmuxSession(target, { beforeCreate }))
      .resolves.toMatchObject({ ok: true, action: 'created' })
    expect(beforeCreate).toHaveBeenCalledTimes(1)
    const create = fake.calls.find((call) => call.args[0] === 'new-session')
    expect(create?.args.slice(0, 7)).toEqual([
      'new-session', '-d', '-s', target.tmuxSession, '-c', target.cwd,
      expect.any(String),
    ])
    expect(create?.args.at(-1)).toContain('codex')
    expect(create?.args.at(-1)).toContain('exec')
    expect(create?.args.at(-1)).not.toContain('codex;')
    expect(create?.args.at(-1)).not.toContain("exec '/bin/bash'")
    expect(create?.args.at(-1)).not.toContain('--unsafe-original-option')
  })

  it('creates a new managed tmux directly in an explicitly restored Codex session', async () => {
    const target = { ...agent(), command: 'codex' }
    const fake = dependencies(false)
    await expect(new SessionManager(fake.value).createNewTmuxSession(target, {
      recoveryBinding: binding(target, 'codex'),
    })).resolves.toMatchObject({ ok: true, action: 'recovery-started' })
    const create = fake.calls.find((call) => call.args[0] === 'new-session')
    expect(create?.args.at(-1)).toContain('codex')
    expect(create?.args.at(-1)).toContain('resume')
    expect(create?.args.at(-1)).toContain('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  })

  it('restores a configured AI command with the provider as the pane root', async () => {
    const target = { ...agent(), command: 'codex --full-auto' }
    const fake = dependencies(false)

    await expect(new SessionManager(fake.value).ensureTmuxSession(target))
      .resolves.toMatchObject({ ok: true, action: 'created' })
    const create = fake.calls.find((call) => call.args[0] === 'new-session')
    expect(create?.args.at(-1)).toContain('exec codex --full-auto')
    expect(create?.args.at(-1)).not.toContain('codex --full-auto;')
    expect(create?.args.at(-1)).not.toContain("exec '/bin/bash'")
  })

  it('refuses a new Agent when its exact tmux name already exists', async () => {
    const target = { ...agent(), command: 'codex' }
    const fake = dependencies(true)

    await expect(new SessionManager(fake.value).createNewTmuxSession(target))
      .resolves.toMatchObject({ ok: false, action: 'conflict' })
    expect(fake.calls.some((call) => call.args[0] === 'new-session')).toBe(false)
  })

  it('leaves a surviving tmux session untouched so the desktop can reattach it', async () => {
    const target = agent()
    const fake = dependencies(true)
    const manager = new SessionManager(fake.value)

    await expect(manager.ensureTmuxSession(target, { recoveryBinding: binding(target, 'codex') }))
      .resolves.toMatchObject({ ok: true, action: 'exists' })
    expect(fake.calls.filter((call) => call.args[0] === 'new-session')).toHaveLength(0)
  })

  it.each([
    ['codex', 'codex', ['codex', 'resume', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']],
    ['claude', 'claude', ['claude', '--resume', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']],
    ['antigravity', 'antigravity', ['agy', '--conversation', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']],
  ] as const)('starts an exact saved %s conversation in the configured tmux session', async (kind, provider, expected) => {
    const target = agent(kind)
    const fake = dependencies(false)
    const beforeCreate = vi.fn()
    const manager = new SessionManager(fake.value)

    await expect(manager.ensureTmuxSession(target, {
      recoveryBinding: binding(target, provider),
      beforeCreate,
    })).resolves.toMatchObject({ ok: true, action: 'recovery-started' })

    expect(beforeCreate).toHaveBeenCalledTimes(1)
    const create = fake.calls.find((call) => call.args[0] === 'new-session')
    expect(create?.args.slice(0, 7)).toEqual([
      'new-session', '-d', '-s', target.tmuxSession, '-c', target.cwd,
      expect.any(String),
    ])
    for (const token of expected) expect(create?.args.at(-1)).toContain(token)
    expect(create?.args.at(-1)).not.toContain('--unsafe-original-option')
    expect(fake.calls.find((call) => call.args[0] === 'rename-window')?.args)
      .toContain(`=${target.tmuxSession}:`)
  })

  it('coalesces simultaneous recovery clicks into one tmux creation', async () => {
    const target = agent()
    const fake = dependencies(false)
    const manager = new SessionManager(fake.value)
    const saved = binding(target, 'codex')

    const [first, second] = await Promise.all([
      manager.ensureTmuxSession(target, { recoveryBinding: saved }),
      manager.ensureTmuxSession(target, { recoveryBinding: saved }),
    ])

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(fake.calls.filter((call) => call.args[0] === 'new-session')).toHaveLength(1)
  })

  it('resumes into a surviving empty shell instead of leaving an empty tmux window', async () => {
    const target = agent()
    const calls: Array<{ executable: string; args: string[] }> = []
    const dependencies: SessionManagerDependencies = {
      commandExists: vi.fn(async () => true),
      execFile: vi.fn(async (executable, args) => {
        calls.push({ executable, args: [...args] })
        if (executable === 'tmux' && args[0] === 'has-session') return { stdout: '', stderr: '' }
        if (executable === 'tmux' && args[0] === 'list-panes') {
          return { stdout: '%7\t321\t0\tbash\n', stderr: '' }
        }
        if (executable === 'tmux' && args[0] === 'display-message') {
          return { stdout: '321\t0\tbash\n', stderr: '' }
        }
        if (executable === 'ps') return { stdout: '321 1 bash bash\n', stderr: '' }
        return { stdout: '', stderr: '' }
      }),
      shell: () => '/bin/bash',
    }

    await expect(new SessionManager(dependencies).ensureTmuxSession(target, {
      recoveryBinding: binding(target, 'codex'),
    })).resolves.toMatchObject({ ok: true, action: 'recovery-started' })

    const respawn = calls.find((call) => call.args[0] === 'respawn-pane')
    expect(respawn?.args).toContain('%7')
    expect(respawn?.args.at(-1)).toContain('codex')
    expect(respawn?.args.at(-1)).toContain('resume')
    expect(calls.some((call) => call.args[0] === 'new-session')).toBe(false)
  })

  it('does not replace a shell foreground while the provider still exists below the pane', async () => {
    const target = agent()
    const calls: Array<{ executable: string; args: string[] }> = []
    const dependencies: SessionManagerDependencies = {
      commandExists: vi.fn(async () => true),
      execFile: vi.fn(async (executable, args) => {
        calls.push({ executable, args: [...args] })
        if (executable === 'tmux' && args[0] === 'has-session') return { stdout: '', stderr: '' }
        if (executable === 'tmux' && args[0] === 'list-panes') {
          return { stdout: '%7\t321\t0\tbash\n', stderr: '' }
        }
        if (executable === 'ps') {
          return { stdout: '321 1 bash bash\n400 321 codex codex resume aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\n', stderr: '' }
        }
        return { stdout: '', stderr: '' }
      }),
      shell: () => '/bin/bash',
    }

    await expect(new SessionManager(dependencies).ensureTmuxSession(target, {
      recoveryBinding: binding(target, 'codex'),
    })).resolves.toMatchObject({ ok: true, action: 'exists' })
    expect(calls.some((call) => call.args[0] === 'respawn-pane')).toBe(false)
  })

  it('opens the Codex history picker instead of creating an empty tmux session when no unique binding exists', async () => {
    const target = { ...agent(), command: '' }
    const fake = dependencies(false)

    await expect(new SessionManager(fake.value).ensureTmuxSession(target))
      .resolves.toMatchObject({ ok: true, action: 'recovery-selection-required' })
    const create = fake.calls.find((call) => call.args[0] === 'new-session')
    expect(create?.args.at(-1)).toContain('resume')
    expect(create?.args.at(-1)).toContain('--all')
  })

  it('never creates an empty unsupported-provider tmux session without history or a launch command', async () => {
    const target = { ...agent('antigravity'), command: '' }
    const fake = dependencies(false)

    await expect(new SessionManager(fake.value).ensureTmuxSession(target))
      .resolves.toMatchObject({ ok: false, action: 'recovery-unavailable' })
    expect(fake.calls.some((call) => call.args[0] === 'new-session')).toBe(false)
  })
})
