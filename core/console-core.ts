import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  CORE_PROTOCOL_VERSION,
  CORE_RPC_ERROR,
  CoreRpcException,
  isMethodAllowedForChannel,
  type CoreBootstrapResult,
  type CoreConfigCommitParams,
  type CoreConfigResult,
  type CoreCreateAgentParams,
  type CoreCreatedAgent,
  type CoreHandlerMethod,
  type CorePreparedAgent,
  type CorePreparedProject,
  type CoreRequestContext,
} from '../shared/core-protocol'
import type {
  ActionResult,
  AgentConfig,
  CoreHealth,
  CreateAgentInput,
  CreatableAiCli,
  RuntimeAgent,
  RuntimeSnapshot,
} from '../shared/types'
import type {
  RemoteAgentCreationResult,
  RemoteAgentHistoryPage,
  RemoteAgentRemovalResult,
  RemoteAgentRecoveryResult,
  RemoteAgentUpdateResult,
  RemoteCapabilities,
  RemoteEventsParams,
  RemoteHistoryProvider,
  RemoteHistoryRequest,
  RemoteMessageDocumentChunk,
  RemoteMessageDocumentSelector,
  RemoteUpdateAgentInput,
} from '../shared/remote-protocol'
import {
  CoreTaskRuntime,
  type CoreTaskRuntimeDependencies,
} from './adapters/core-task-runtime'
import {
  createRemoteAgentDetail,
  createRemoteDashboard,
  remoteTaskView,
} from './remote-projection'
import { ProcessMonitor } from './services/process-monitor'
import { SessionMessageDocumentTooLargeError } from './services/session-history-reader'
import { SessionRecoveryResolver } from './services/session-recovery-resolver'
import { SessionManager } from './services/session-manager'
import { StateStore, stateRevision } from './services/state-store'
import { commandExists, loginShellCommandExists, SystemManager } from './services/system-manager'
import {
  TaskLedger,
  type SnapshotTaskAdapterSelector,
} from './services/task-ledger'
import {
  TaskCommandService,
  type TaskActionAdapters,
} from './services/task-command-service'
import {
  CoreRemoteManager,
  type CoreRemoteRuntimeOptions,
} from './remote/core-remote-manager'

type DesktopEventPublisher = (type: string, payload: unknown) => void

export interface ConsoleCoreOptions {
  taskAdapters?: TaskActionAdapters
  selectSnapshotAdapter?: SnapshotTaskAdapterSelector
  runtime?: CoreTaskRuntimeDependencies
  remote?: CoreRemoteRuntimeOptions
  sessionRecovery?: Pick<SessionRecoveryResolver, 'resolve'>
    & Partial<Pick<SessionRecoveryResolver, 'resolveExact'>>
  sessions?: Pick<SessionManager, 'listTmuxSessionNames' | 'createNewTmuxSession' | 'ensureTmuxSession'>
  commandExists?: (command: string) => Promise<boolean>
  loginShellCommandExists?: (command: string) => Promise<boolean>
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'Request parameters must be an object.')
  }
  return value as Record<string, unknown>
}

function identifier(params: unknown, key: string): string {
  const value = record(params)[key]
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_.:-]{1,160}$/.test(value)) {
    throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, `${key} is invalid.`)
  }
  return value
}

const CREATE_AGENT_KEYS = [
  'projectId', 'name', 'cli', 'tmuxSession', 'cwd', 'goal', 'note', 'recoverySessionId', 'autoStart',
] as const
const CREATABLE_AI_CLIS = new Set<CreatableAiCli>(['codex', 'claude', 'gemini', 'antigravity'])

function createText(
  value: unknown,
  label: string,
  max: number,
  options: { empty?: boolean; multiline?: boolean } = {},
): string {
  if (typeof value !== 'string') {
    throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, `${label} must be text.`)
  }
  const text = value.trim()
  const invalidControls = options.multiline
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
    : /[\u0000-\u001f\u007f]/
  if ((!options.empty && !text) || text.length > max || invalidControls.test(text)) {
    throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, `${label} is invalid.`)
  }
  return text
}

function createAgentInput(value: unknown): CreateAgentInput {
  const input = record(value)
  const keys = Object.keys(input)
  const required = CREATE_AGENT_KEYS.filter((key) => key !== 'recoverySessionId')
  if (keys.some((key) => !CREATE_AGENT_KEYS.includes(key as typeof CREATE_AGENT_KEYS[number]))
    || required.some((key) => !Object.prototype.hasOwnProperty.call(input, key))) {
    throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'Agent creation contains unknown or missing fields.')
  }
  if (!CREATABLE_AI_CLIS.has(input.cli as CreatableAiCli)) {
    throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'AI CLI provider is invalid.')
  }
  if (typeof input.autoStart !== 'boolean') {
    throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'autoStart must be a boolean.')
  }
  const tmuxSession = createText(input.tmuxSession, 'tmux session', 80, { empty: true })
  if (tmuxSession && !/^[a-zA-Z0-9_.-]{1,80}$/.test(tmuxSession)) {
    throw new CoreRpcException(
      CORE_RPC_ERROR.INVALID_PARAMS,
      'tmux session names may only use letters, numbers, dot, dash, and underscore.',
    )
  }
  const recoverySessionId = createText(
    input.recoverySessionId ?? '',
    'Recovery session ID',
    64,
    { empty: true },
  ).toLowerCase()
  if (recoverySessionId && !/^[a-f0-9-]{16,64}$/.test(recoverySessionId)) {
    throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'Recovery session ID is invalid.')
  }
  return {
    projectId: identifier({ projectId: input.projectId }, 'projectId'),
    name: createText(input.name, 'Agent name', 100),
    cli: input.cli as CreatableAiCli,
    tmuxSession,
    cwd: createText(input.cwd, 'Working directory', 1_000, { empty: true }),
    goal: createText(input.goal, 'Goal', 4_000, { empty: true, multiline: true }),
    note: createText(input.note, 'Note', 4_000, { empty: true, multiline: true }),
    recoverySessionId,
    autoStart: input.autoStart,
  }
}

function automaticTmuxBase(name: string, cli: CreatableAiCli): string {
  const slug = name
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .replace(/-{2,}/g, '-')
  const provider = cli === 'antigravity' ? 'agy' : cli
  return (slug || provider).slice(0, 70) || 'agent'
}

function allocateTmuxName(base: string, reserved: ReadonlySet<string>): string {
  if (!reserved.has(base)) return base
  for (let suffix = 2; suffix <= 10_000; suffix += 1) {
    const marker = `-${suffix}`
    const candidate = `${base.slice(0, 80 - marker.length)}${marker}`
    if (!reserved.has(candidate)) return candidate
  }
  throw new CoreRpcException(CORE_RPC_ERROR.CONFLICT, 'No unique tmux session name could be allocated.')
}

const RECOVERY_BINDING_SCAN_ATTEMPTS = 3

export function recoveryBindingScanAttempts(action: string): number {
  // An already-existing session has not acquired a new process identity. One
  // fresh snapshot is enough either to prove it or to report that it remains
  // unsafe. Repeating a full workstation scan cannot change a stable shell
  // wrapper and previously kept phone requests open for 49-78 seconds.
  if (action === 'exists') return 1
  return ['created', 'restarted', 'recovery-started', 'recovery-selection-required'].includes(action)
    ? RECOVERY_BINDING_SCAN_ATTEMPTS
    : 1
}

export class ConsoleCore {
  private readonly store: StateStore
  private readonly system = new SystemManager()
  private readonly sessions: Pick<SessionManager, 'listTmuxSessionNames' | 'createNewTmuxSession' | 'ensureTmuxSession'>
  private readonly directCommandExists: (command: string) => Promise<boolean>
  private readonly loginCommandExists: (command: string) => Promise<boolean>
  private readonly sessionRecovery: Pick<SessionRecoveryResolver, 'resolve'>
    & Partial<Pick<SessionRecoveryResolver, 'resolveExact'>>
  private readonly monitor: ProcessMonitor
  private ledger: TaskLedger | null = null
  private commands: TaskCommandService | null = null
  private taskRuntime: CoreTaskRuntime | null = null
  private remoteManager: CoreRemoteManager | null = null
  private publishDesktop: DesktopEventPublisher = () => undefined
  private currentRevision = ''
  private commitQueue: Promise<void> = Promise.resolve()
  private snapshotQueue: Promise<void> = Promise.resolve()
  private started = false
  private structuredCodex: CoreHealth['structuredCodex'] = 'unavailable'
  private readonly startedAt = new Date().toISOString()

  constructor(
    private readonly userDataPath: string,
    private readonly appVersion: string,
    private readonly options: ConsoleCoreOptions = {},
  ) {
    this.store = new StateStore(userDataPath)
    this.sessions = options.sessions ?? new SessionManager()
    this.directCommandExists = options.commandExists ?? commandExists
    this.loginCommandExists = options.loginShellCommandExists ?? loginShellCommandExists
    this.monitor = new ProcessMonitor(
      () => this.store.current,
      this.system,
      (agentId) => this.ledger?.getSessionRecoveryBinding(agentId) ?? null,
    )
    this.sessionRecovery = options.sessionRecovery ?? new SessionRecoveryResolver()
  }

  setDesktopEventPublisher(publisher: DesktopEventPublisher): void {
    this.publishDesktop = publisher
  }

  setClientCount(channel: 'desktop' | 'gateway', count: number): void {
    if (channel === 'desktop') this.monitor.setActiveClients(count)
  }

  async start(): Promise<void> {
    if (this.started) return
    const state = await this.store.load()
    await this.store.createPreCoreSnapshot('v0.4')
    this.currentRevision = stateRevision(state)
    this.ledger = new TaskLedger(path.join(this.userDataPath, 'console-core.sqlite'))
    this.taskRuntime = this.options.runtime
      ? new CoreTaskRuntime(this.ledger, this.options.runtime, {
          publishRemote: () => undefined,
          publishDesktop: (type, payload) => this.publishDesktop(type, payload),
        })
      : null
    this.commands = new TaskCommandService(
      this.ledger,
      { ...this.taskRuntime?.actionAdapters(), ...this.options.taskAdapters },
      () => undefined,
    )
    this.structuredCodex = this.taskRuntime && await commandExists('codex') ? 'deferred' : 'unavailable'
    this.monitor.subscribe((snapshot) => {
      this.publishDesktop('runtime.snapshot', snapshot)
      const update = async () => {
        try {
          if (this.taskRuntime) {
            await this.taskRuntime.reconcileSnapshot(snapshot, this.options.selectSnapshotAdapter)
          } else {
            this.ledger?.updateFromSnapshot(snapshot, this.options.selectSnapshotAdapter)
          }
        } catch (error) {
          console.error('Console Core could not update its local task ledger', error)
        }
      }
      this.snapshotQueue = this.snapshotQueue.then(update, update)
    })
    this.monitor.start()
    await this.monitor.scan(false)
    await this.snapshotQueue
    this.remoteManager = new CoreRemoteManager({
      ...this.options.remote,
      userDataPath: this.userDataPath,
      appVersion: this.appVersion,
      startedAt: this.startedAt,
      actions: {
        dashboard: () => this.remoteDashboard(),
        agent: (agentId) => this.remoteAgent(agentId),
        history: (agentId, request) => this.remoteHistory(agentId, request),
        messageDocument: (agentId, selector, cursor) => this.remoteMessageDocument(agentId, selector, cursor),
        createAgent: async (input, effectGuard): Promise<RemoteAgentCreationResult> => {
          const created = await this.createAgent({ input }, effectGuard)
          return {
            agentId: created.agent.id,
            projectId: created.agent.projectId,
            name: created.agent.name,
            kind: created.agent.kind === 'codex' || created.agent.kind === 'claude' || created.agent.kind === 'antigravity'
              ? created.agent.kind
              : 'other',
            tmuxSession: created.agent.tmuxSession,
            mobileAccessGranted: created.mobileAccessGranted,
            preparation: created.preparation,
          }
        },
        updateAgent: (agentId, input, effectGuard) => this.updateRemoteAgent(agentId, input, effectGuard),
        removeAgent: (agentId, effectGuard) => this.removeRemoteAgent(agentId, effectGuard),
        task: (taskId) => {
          const task = this.requireLedger().getTask(taskId)
          if (!task) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Task not found.')
          return remoteTaskView(task)
        },
        events: (params) => this.remoteEvents(params),
        recoverAgent: (agentId, effectGuard) => this.recoverRemoteAgent(agentId, effectGuard),
        message: (params, effectGuard) => this.requireCommands().message(params, effectGuard),
        key: (params, effectGuard) => this.requireCommands().key(params, effectGuard),
        toggleHistory: (params, effectGuard) => this.requireCommands().toggleHistory(params, effectGuard),
        interrupt: (params, effectGuard) => this.requireCommands().interrupt(params, effectGuard),
        decideApproval: (params, effectGuard) => this.requireCommands().decideApproval(params, effectGuard),
        terminalFrame: (taskId) => {
          const task = this.requireLedger().getTask(taskId)
          if (!task) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Task not found.')
          if (!this.taskRuntime) throw new CoreRpcException(CORE_RPC_ERROR.ADAPTER_UNAVAILABLE, 'Terminal view is unavailable.')
          return this.taskRuntime.terminalFrame(task)
        },
      },
      getConsoleState: () => this.store.current,
      publishDesktop: (type, payload) => this.publishDesktop(type, payload),
    })
    await this.remoteManager.start()
    this.started = true
  }

  async stop(): Promise<void> {
    if (!this.started && !this.ledger && !this.remoteManager && !this.taskRuntime) return
    this.monitor.stop()
    await this.snapshotQueue
    await this.store.flush()
    await this.remoteManager?.stop()
    this.remoteManager = null
    this.taskRuntime?.stop()
    this.taskRuntime = null
    this.commands = null
    this.ledger?.close()
    this.ledger = null
    this.started = false
  }

  async handle(method: CoreHandlerMethod, params: unknown, context: CoreRequestContext): Promise<unknown> {
    if (!this.started) throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'Console Core is still starting.')
    if (!isMethodAllowedForChannel(method, context.channel)) {
      throw new CoreRpcException(CORE_RPC_ERROR.FORBIDDEN_CHANNEL, `Method is not available on ${context.channel}.`)
    }
    if (method.startsWith('remote.')) return this.requireRemoteManager().handle(method, params, context)
    switch (method) {
      case 'core.health':
        return this.health()
      case 'core.bootstrap':
        return this.bootstrap()
      case 'core.flush':
        await this.flush()
        return { ok: true }
      case 'config.get':
        return this.config()
      case 'config.commit':
        return this.commit(params)
      case 'agent.create':
        return this.createAgent(params)
      case 'runtime.get':
        return this.monitor.current ?? this.monitor.scan(false)
      case 'runtime.refresh':
        return this.monitor.scan(true)
      case 'terminal.open':
        return this.prepareAgent(identifier(params, 'agentId'), true)
      case 'terminal.close':
        return this.prepareAgent(identifier(params, 'agentId'), false)
      case 'project.restore':
        return this.prepareProject(identifier(params, 'projectId'))
      case 'task.list':
        return this.requireLedger().listTasks()
      case 'task.get': {
        const task = this.requireLedger().getTask(identifier(params, 'taskId'))
        if (!task) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Task not found.')
        return task
      }
      case 'approval.list':
        return this.requireLedger().listApprovals()
      case 'approval.get': {
        const approval = this.requireLedger().getApproval(identifier(params, 'approvalId'))
        if (!approval) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Approval not found.')
        return approval
      }
      case 'task.start': {
        const values = record(params)
        return this.withRuntime(() => this.requireTaskRuntime().startStructured(
          this.findAgent(identifier(values, 'agentId')),
          values.prompt,
        ))
      }
      case 'task.message': {
        const values = record(params)
        return this.withRuntime(() => this.requireTaskRuntime().messageStructured(
          identifier(values, 'taskId'),
          typeof values.message === 'string' ? values.message : '',
        ))
      }
      case 'task.interrupt':
        return this.withRuntime(() => this.requireTaskRuntime().interruptStructured(identifier(params, 'taskId')))
      case 'approval.decide': {
        const values = record(params)
        if (values.decision !== 'approve' && values.decision !== 'reject') {
          throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'decision must be approve or reject.')
        }
        const decision = values.decision
        return this.withRuntime(() => this.requireTaskRuntime().decideStructuredApproval(
          identifier(values, 'taskId'),
          identifier(values, 'approvalId'),
          decision,
        ))
      }
    }
  }

  private health(): CoreHealth {
    return {
      appVersion: this.appVersion,
      protocolVersion: CORE_PROTOCOL_VERSION,
      startedAt: this.startedAt,
      pid: process.pid,
      transport: 'unix',
      stateRevision: this.currentRevision,
      structuredCodex: this.structuredCodex,
      tcpListening: false,
    }
  }

  private async bootstrap(): Promise<CoreBootstrapResult> {
    const snapshot = this.monitor.current ?? await this.monitor.scan(true)
    return {
      state: this.store.current,
      stateRevision: this.currentRevision,
      snapshot,
      stateNotice: this.store.loadNotice,
      health: this.health(),
    }
  }

  private config(): CoreConfigResult {
    return { state: this.store.current, stateRevision: this.currentRevision }
  }

  private commit(params: unknown): Promise<CoreConfigResult> {
    const operation = this.commitQueue.then(async () => {
      const value = record(params) as unknown as CoreConfigCommitParams
      if (typeof value.expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(value.expectedRevision)) {
        throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'expectedRevision must be a SHA-256 revision.')
      }
      if (value.expectedRevision !== this.currentRevision) {
        throw new CoreRpcException(CORE_RPC_ERROR.STALE_STATE, 'The saved configuration changed in another client.', {
          currentRevision: this.currentRevision,
        })
      }
      const state = await this.store.save(value.state)
      this.currentRevision = stateRevision(state)
      this.monitor.restart()
      void this.monitor.scan(true).catch((error) => {
        console.error('Console Core could not refresh after saving configuration', error)
      })
      const result = { state, stateRevision: this.currentRevision }
      this.publishDesktop('config.changed', result)
      this.remoteManager?.notifyConsoleSettingsChanged()
      return result
    })
    this.commitQueue = operation.then(() => undefined, () => undefined)
    return operation
  }

  private createAgent(
    params: unknown,
    beforeEffect: () => void = () => undefined,
  ): Promise<CoreCreatedAgent> {
    const values = record(params)
    const keys = Object.keys(values).sort()
    if (!Object.prototype.hasOwnProperty.call(values, 'input')
      || keys.some((key) => key !== 'expectedRevision' && key !== 'input')) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'Agent creation parameters are invalid.')
    }
    const expectedRevision = values.expectedRevision
    if (expectedRevision !== undefined
      && (typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision))) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'expectedRevision must be a SHA-256 revision.')
    }
    const input = createAgentInput(values.input)

    const operation = this.commitQueue.then(async () => {
      if (expectedRevision !== undefined && expectedRevision !== this.currentRevision) {
        throw new CoreRpcException(CORE_RPC_ERROR.STALE_STATE, 'The saved configuration changed in another client.', {
          currentRevision: this.currentRevision,
        })
      }
      const current = this.store.current
      const project = current.projects.find((item) => item.id === input.projectId)
      if (!project) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Project not found.')
      if (!await this.directCommandExists('tmux')) {
        throw new CoreRpcException(CORE_RPC_ERROR.ADAPTER_UNAVAILABLE, 'tmux is not installed on this workstation.')
      }
      const kind: AgentConfig['kind'] = input.cli === 'codex'
        ? 'codex'
        : input.cli === 'claude'
          ? 'claude'
          : 'antigravity'
      let exactRecovery: Awaited<ReturnType<SessionRecoveryResolver['resolveExact']>> = null
      if (input.recoverySessionId) {
        if (input.cli === 'gemini') {
          throw new CoreRpcException(
            CORE_RPC_ERROR.INVALID_PARAMS,
            'Gemini CLI does not use Antigravity conversation IDs; start it without a recovery UUID.',
          )
        }
        if (!this.sessionRecovery.resolveExact) {
          throw new CoreRpcException(CORE_RPC_ERROR.ADAPTER_UNAVAILABLE, 'Exact provider session recovery is unavailable.')
        }
        exactRecovery = await this.sessionRecovery.resolveExact(kind, input.recoverySessionId)
        if (!exactRecovery || exactRecovery.provider !== kind) {
          throw new CoreRpcException(
            CORE_RPC_ERROR.NOT_FOUND,
            'The requested UUID was not found in the selected provider’s local history.',
          )
        }
        const occupied = this.requireLedger().listSessionRecoveryBindings().find((binding) => (
          binding.provider === exactRecovery!.provider
          && binding.sessionId === exactRecovery!.sessionId
          && current.agents.some((agent) => agent.id === binding.agentId)
        ))
        if (occupied) {
          throw new CoreRpcException(
            CORE_RPC_ERROR.CONFLICT,
            'That provider conversation is already managed by another Agent.',
          )
        }
      }
      const executable = await this.createExecutable(input.cli)
      const cwd = await this.createWorkingDirectory(input.cwd)
      const reserved = await this.sessions.listTmuxSessionNames()
      for (const agent of current.agents) {
        if (agent.tmuxSession) reserved.add(agent.tmuxSession)
      }
      if (input.tmuxSession && reserved.has(input.tmuxSession)) {
        throw new CoreRpcException(CORE_RPC_ERROR.CONFLICT, `tmux session ${input.tmuxSession} is already in use.`)
      }
      let tmuxSession = input.tmuxSession
        || allocateTmuxName(automaticTmuxBase(input.name, input.cli), reserved)
      let agent: AgentConfig = {
        id: `agent-${randomUUID()}`,
        projectId: project.id,
        name: input.name,
        emoji: '',
        color: project.color,
        kind,
        terminalTitle: input.name,
        terminalApp: 'auto',
        tmuxSession,
        command: executable,
        cwd,
        note: input.note,
        goal: input.goal,
        matchPattern: '',
        logPath: '',
        autoStart: input.autoStart,
        order: current.agents.filter((item) => item.projectId === project.id).length,
        pid: null,
        statusOverride: null,
      }

      const recoveryBinding = exactRecovery ? {
        agentId: agent.id,
        provider: exactRecovery.provider,
        sessionId: exactRecovery.sessionId,
        observedAt: new Date().toISOString(),
      } : null

      let preparation = await this.sessions.createNewTmuxSession(agent, {
        beforeCreate: beforeEffect,
        recoveryBinding,
      })
      if (!input.tmuxSession) {
        for (let attempt = 0; !preparation.ok && preparation.action === 'conflict' && attempt < 8; attempt += 1) {
          reserved.add(tmuxSession)
          tmuxSession = allocateTmuxName(automaticTmuxBase(input.name, input.cli), reserved)
          agent = { ...agent, tmuxSession }
          preparation = await this.sessions.createNewTmuxSession(agent, {
            beforeCreate: beforeEffect,
            recoveryBinding: recoveryBinding ? { ...recoveryBinding, agentId: agent.id } : null,
          })
        }
      }
      if (!preparation.ok && preparation.action === 'conflict') {
        throw new CoreRpcException(CORE_RPC_ERROR.CONFLICT, preparation.message)
      }

      // A failed launch is still a useful, safely configured Agent that the
      // user can retry after fixing the local CLI. A name collision is never
      // persisted, because a later click must not adopt somebody else's tmux.
      beforeEffect()
      const state = await this.store.save({ ...current, agents: [...current.agents, agent] })
      const savedAgent = state.agents.find((item) => item.id === agent.id)
      if (!savedAgent) throw new CoreRpcException(CORE_RPC_ERROR.INTERNAL_ERROR, 'Created Agent was not saved.')
      if (recoveryBinding) this.requireLedger().saveSessionRecoveryBinding(recoveryBinding)
      this.currentRevision = stateRevision(state)
      this.monitor.restart()
      const result = { state, stateRevision: this.currentRevision }
      this.publishDesktop('config.changed', result)

      const mobileAccessGranted = this.remoteManager?.grantNewAgent(savedAgent.id) ?? true
      await this.monitor.scan(true).catch((error) => {
        console.error('Console Core could not refresh after creating an Agent', error)
      })
      await this.snapshotQueue
      this.remoteManager?.notifyConsoleSettingsChanged()
      return { ...result, agent: savedAgent, preparation, mobileAccessGranted }
    })
    this.commitQueue = operation.then(() => undefined, () => undefined)
    return operation
  }

  private async createExecutable(cli: CreatableAiCli): Promise<string> {
    const candidates = cli === 'antigravity' ? ['agy', 'antigravity-cli'] : [cli]
    for (const candidate of candidates) {
      if (await this.directCommandExists(candidate) || await this.loginCommandExists(candidate)) return candidate
    }
    const label = cli === 'antigravity' ? 'Antigravity' : cli === 'gemini' ? 'Gemini' : cli === 'claude' ? 'Claude' : 'Codex'
    throw new CoreRpcException(CORE_RPC_ERROR.ADAPTER_UNAVAILABLE, `${label} CLI is not installed on this workstation.`)
  }

  private updateRemoteAgent(
    agentId: string,
    input: RemoteUpdateAgentInput,
    beforeEffect: () => void,
  ): Promise<RemoteAgentUpdateResult> {
    const id = identifier({ agentId }, 'agentId')
    const name = createText(input.name, 'Agent name', 100)
    const displayName = createText(input.displayName, 'Agent display name', 120)
    const operation = this.commitQueue.then(async () => {
      const current = this.store.current
      const existing = current.agents.find((agent) => agent.id === id)
      if (!existing) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Agent not found.')
      beforeEffect()
      const state = await this.store.save({
        ...current,
        agents: current.agents.map((agent) => agent.id === id
          ? { ...agent, name, terminalTitle: displayName }
          : agent),
      })
      this.currentRevision = stateRevision(state)
      this.monitor.restart()
      const result = { state, stateRevision: this.currentRevision }
      this.publishDesktop('config.changed', result)
      await this.monitor.scan(true).catch((error) => {
        console.error('Console Core could not refresh after updating an Agent', error)
      })
      await this.snapshotQueue
      this.remoteManager?.notifyConsoleSettingsChanged()
      return { agentId: id, name, displayName }
    })
    this.commitQueue = operation.then(() => undefined, () => undefined)
    return operation
  }

  private removeRemoteAgent(
    agentId: string,
    beforeEffect: () => void,
  ): Promise<RemoteAgentRemovalResult> {
    const id = identifier({ agentId }, 'agentId')
    const operation = this.commitQueue.then(async () => {
      const current = this.store.current
      const existing = current.agents.find((agent) => agent.id === id)
      if (!existing) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Agent not found.')
      const remaining = current.agents.filter((agent) => agent.id !== id)
      const orderById = new Map<string, number>()
      for (const projectId of new Set(remaining.map((agent) => agent.projectId))) {
        remaining
          .filter((agent) => agent.projectId === projectId)
          .sort((left, right) => left.order - right.order)
          .forEach((agent, order) => orderById.set(agent.id, order))
      }
      beforeEffect()
      const state = await this.store.save({
        ...current,
        agents: remaining.map((agent) => ({ ...agent, order: orderById.get(agent.id) ?? agent.order })),
      })
      this.currentRevision = stateRevision(state)
      this.monitor.restart()
      const result = { state, stateRevision: this.currentRevision }
      this.publishDesktop('config.changed', result)
      await this.monitor.scan(true).catch((error) => {
        console.error('Console Core could not refresh after removing an Agent', error)
      })
      await this.snapshotQueue
      this.remoteManager?.notifyConsoleSettingsChanged()
      return {
        agentId: id,
        name: existing.name,
        removed: true as const,
        processPreserved: true as const,
      }
    })
    this.commitQueue = operation.then(() => undefined, () => undefined)
    return operation
  }

  private async createWorkingDirectory(value: string): Promise<string> {
    const home = os.homedir()
    const expanded = !value || value === '~'
      ? home
      : value.startsWith('~/')
        ? path.join(home, value.slice(2))
        : value
    if (!path.isAbsolute(expanded) || path.normalize(expanded) !== expanded) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'Working directory must be one normalized absolute path.')
    }
    try {
      const stat = await fs.stat(expanded)
      if (!stat.isDirectory()) throw new Error('not-directory')
    } catch {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Working directory does not exist or is not a directory.')
    }
    return expanded
  }

  private async prepareAgent(agentId: string, ensureSession: boolean): Promise<CorePreparedAgent> {
    const agent = this.findAgent(agentId)
    const aiCli = agent.kind === 'codex' || agent.kind === 'claude' || agent.kind === 'antigravity'
    // Clicking/focusing an Agent is an explicit opportunity to bind its exact
    // provider conversation. Refresh before choosing a recovery command so a
    // live CLI always wins over historical name matching.
    if (ensureSession && aiCli) await this.refreshAgentSessionBinding(agent.id)
    const recoveryBinding = ensureSession && agent.tmuxSession
      ? await this.resolveRecoveryBinding(agent)
      : null
    const preparation = ensureSession && agent.tmuxSession
      ? await this.sessions.ensureTmuxSession(agent, {
          recoveryBinding,
        })
      : { ok: true, action: 'prepared', message: `${agent.name} is ready for the desktop terminal.` }
    if (ensureSession && aiCli && preparation.ok) {
      await this.refreshAgentSessionBinding(
        agent.id,
        ['created', 'restarted', 'recovery-started', 'recovery-selection-required'].includes(preparation.action) ? 5 : 1,
      )
    }
    const runtimePid = this.monitor.current?.agents.find((item) => item.id === agent.id)?.pid ?? agent.pid ?? null
    return { agent, runtimePid, preparation }
  }

  private async refreshAgentSessionBinding(agentId: string, attempts = 1): Promise<void> {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      await this.monitor.scan(false)
      await this.snapshotQueue
      if (this.recoveryBinding(this.findAgent(agentId))) return
      if (attempt + 1 < attempts) await delay(200)
    }
  }

  private async prepareProject(projectId: string): Promise<CorePreparedProject> {
    if (!this.store.current.projects.some((project) => project.id === projectId)) {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Project not found.')
    }
    const configs = this.store.current.agents
      .filter((agent) => agent.projectId === projectId)
      .filter((agent) => agent.autoStart || agent.tmuxSession || agent.command)
      .sort((a, b) => a.order - b.order)
    if (configs.length === 0) {
      return {
        agents: [],
        preparationResults: [{ ok: false, action: 'empty', message: 'No launch command or tmux session is configured in this project.' }],
      }
    }
    const agents: CorePreparedAgent[] = []
    const preparationResults: ActionResult[] = []
    for (const config of configs) {
      const prepared = await this.prepareAgent(config.id, true)
      agents.push(prepared)
      preparationResults.push(prepared.preparation)
    }
    return { agents, preparationResults }
  }

  private remoteDashboard() {
    const snapshot: RuntimeSnapshot | null = this.monitor.current
    if (!snapshot) throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'No runtime snapshot is available yet.')
    const ledger = this.requireLedger()
    return createRemoteDashboard(
      snapshot,
      this.store.current,
      ledger.listTasks(),
      this.remoteCursor(),
      (agent, task) => this.remoteCapabilities(agent, task),
    )
  }

  private remoteAgent(agentId: string) {
    const snapshot: RuntimeSnapshot | null = this.monitor.current
    if (!snapshot) throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'No runtime snapshot is available yet.')
    const ledger = this.requireLedger()
    const result = createRemoteAgentDetail(
      snapshot,
      ledger.listTasks(agentId),
      ledger.listApprovals(),
      this.remoteCursor(),
      (agent, task) => this.remoteCapabilities(agent, task),
      agentId,
    )
    if (!result) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Agent not found.')
    return result
  }

  private async remoteHistory(
    agentId: string,
    request: RemoteHistoryRequest,
  ): Promise<RemoteAgentHistoryPage> {
    const agent = this.findAgent(agentId)
    if (agent.kind !== 'codex' && agent.kind !== 'claude' && agent.kind !== 'antigravity') {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'This Agent does not have provider transcript history.')
    }
    if (request.cursor != null && (!Number.isSafeInteger(request.cursor) || request.cursor < 0)) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'History cursor is invalid.')
    }
    if (!Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > 20) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'History page size is invalid.')
    }
    if (!['backward', 'forward'].includes(request.direction) || !['all', 'user'].includes(request.filter)) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'History mode is invalid.')
    }
    if (request.query != null && (
      typeof request.query !== 'string'
      || request.query !== request.query.trim()
      || Array.from(request.query).length < 1
      || Array.from(request.query).length > 120
      || /[\u0000-\u001f\u007f]/.test(request.query)
    )) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'History search query is invalid.')
    }

    const binding = await this.verifiedRemoteTranscriptBinding(agentId, agent)
    const page = await this.monitor.historyPage(
      agent.kind,
      binding.sessionId,
      request.cursor,
      request.limit,
      request.direction,
      request.filter,
      request.query,
    )
    if (!page) {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'The verified provider transcript is unavailable.')
    }
    return {
      agentId,
      provider: agent.kind,
      sessionId: binding.sessionId,
      capturedAt: new Date().toISOString(),
      ...page,
    }
  }

  private async remoteMessageDocument(
    agentId: string,
    selector: RemoteMessageDocumentSelector,
    cursor: number,
  ): Promise<RemoteMessageDocumentChunk> {
    const agent = this.findAgent(agentId)
    if (agent.kind !== 'codex' && agent.kind !== 'claude' && agent.kind !== 'antigravity') {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'This Agent does not have provider message documents.')
    }
    if (selector !== 'latest' && !/^history-\d{1,16}$/.test(selector)) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'Message document selector is invalid.')
    }
    if (!Number.isSafeInteger(cursor) || cursor < 0 || selector === 'latest' && cursor !== 0) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'Message document cursor is invalid.')
    }
    const binding = await this.verifiedRemoteTranscriptBinding(agentId, agent)
    try {
      const chunk = await this.monitor.messageDocument(agent.kind, binding.sessionId, selector, cursor)
      if (!chunk) {
        throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'The complete provider message is unavailable.')
      }
      return {
        agentId,
        provider: agent.kind,
        sessionId: binding.sessionId,
        ...chunk,
      }
    } catch (error) {
      if (error instanceof SessionMessageDocumentTooLargeError) {
        throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'The complete provider message is too large for safe mobile rendering.')
      }
      throw error
    }
  }

  private async verifiedRemoteTranscriptBinding(
    agentId: string,
    agent: AgentConfig,
  ): Promise<{ provider: RemoteHistoryProvider; sessionId: string }> {
    if (agent.kind !== 'codex' && agent.kind !== 'claude' && agent.kind !== 'antigravity') {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'This Agent does not have provider transcript history.')
    }
    const provider: RemoteHistoryProvider = agent.kind
    const detail = this.remoteAgent(agentId)
    const binding = detail.agent.sessionId
      ? { provider, sessionId: detail.agent.sessionId }
      : await this.resolveRecoveryBinding(agent)
    if (!binding || binding.provider !== provider) {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'No verified provider transcript is available for this Agent.')
    }
    return { provider, sessionId: binding.sessionId }
  }

  private remoteEvents(params: unknown) {
    const value = record(params) as unknown as RemoteEventsParams
    if (!Number.isSafeInteger(value.afterSeq) || value.afterSeq < 0) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'afterSeq must be a non-negative integer.')
    }
    if (value.limit != null && (!Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 1_000)) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'limit must be between 1 and 1000.')
    }
    const ledger = this.requireLedger()
    const result = ledger.events(value.afterSeq, value.limit, value.taskId)
    if (value.streamId && value.streamId !== result.streamId) {
      return { ...result, events: [], resetRequired: true }
    }
    return result
  }

  private remoteCursor() {
    const ledger = this.requireLedger()
    const latestSeq = ledger.latestEventSeq()
    const result = ledger.events(latestSeq, 1)
    return {
      streamId: result.streamId,
      oldestAvailableSeq: result.oldestAvailableSeq,
      latestSeq: result.latestSeq,
    }
  }

  private remoteCapabilities(
    agent: RuntimeAgent,
    task: import('./services/task-ledger').PersistedTask | null,
  ): RemoteCapabilities {
    const actionable = Boolean(task && (
      this.taskRuntime ? this.taskRuntime.canAct(task) : this.commands?.hasAdapter(task.adapter) && task.active
    ))
    const terminal = Boolean(task && this.taskRuntime?.canViewTerminal(task))
    const recover = ['codex', 'claude', 'antigravity'].includes(agent.kind)
      && Boolean(agent.tmuxSession)
      && !terminal
    return {
      view: true,
      viewEvents: true,
      manage: true,
      terminal,
      recover,
      message: actionable,
      approve: actionable && task?.adapter === 'codex-structured',
      interrupt: actionable,
    }
  }

  private recoveryBinding(agent: Pick<AgentConfig, 'id' | 'kind'>) {
    const binding = this.ledger?.getSessionRecoveryBinding(agent.id) ?? null
    return binding?.provider === agent.kind ? binding : null
  }

  private async resolveRecoveryBinding(agent: AgentConfig) {
    const existing = this.recoveryBinding(agent)
    if (existing) return existing
    if (agent.kind !== 'codex' && agent.kind !== 'claude' && agent.kind !== 'antigravity') return null
    const ledger = this.requireLedger()
    const observation = ledger.listObservations().find((item) => item.agentId === agent.id)
    const excludedSessionIds = new Set(
      ledger.listSessionRecoveryBindings()
        .filter((binding) => binding.agentId !== agent.id)
        .map((binding) => binding.sessionId),
    )
    const resolved = await this.sessionRecovery.resolve(agent, {
      firstSeenAt: observation?.firstSeenAt ?? null,
      lastSeenAt: observation?.lastSeenAt ?? null,
      excludedSessionIds,
    })
    if (!resolved || resolved.provider !== agent.kind) return null
    return ledger.saveSessionRecoveryBinding({
      agentId: agent.id,
      provider: resolved.provider,
      sessionId: resolved.sessionId,
      observedAt: new Date().toISOString(),
    })
  }

  private async recoverRemoteAgent(
    agentId: string,
    effectGuard: () => void,
  ): Promise<RemoteAgentRecoveryResult> {
    const agent = this.findAgent(agentId)
    if (!['codex', 'claude', 'antigravity'].includes(agent.kind) || !agent.tmuxSession) {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'This Agent does not have a recoverable tmux AI CLI configuration.')
    }
    const binding = await this.resolveRecoveryBinding(agent)

    const preparation = await this.sessions.ensureTmuxSession(agent, {
      recoveryBinding: binding,
      beforeCreate: effectGuard,
    })
    if (!preparation.ok) {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, preparation.message)
    }

    // A recovered CLI gets a new PID/pane identity and therefore a new remote
    // task. Bound this verification work so the signed HTTP action always
    // finishes well inside the Android read timeout. The dashboard already
    // keeps polling if a newly launched provider needs longer to initialize.
    const scanAttempts = recoveryBindingScanAttempts(preparation.action)
    let terminalBound = false
    for (let attempt = 0; attempt < scanAttempts; attempt += 1) {
      await this.monitor.scan(false)
      await this.snapshotQueue
      const runtime = this.monitor.current?.agents.find((item) => item.id === agent.id)
      const task = this.requireLedger().getActiveTaskForAgent(agent.id)
      if (runtime && task && this.remoteCapabilities(runtime, task).terminal) {
        terminalBound = true
        break
      }
      if (attempt + 1 < scanAttempts) await delay(200)
    }
    if (preparation.action === 'exists' && !terminalBound) {
      throw new CoreRpcException(
        CORE_RPC_ERROR.NOT_ACTIONABLE,
        `${agent.name} already has a tmux session, but its AI CLI could not be bound safely. The session was left untouched.`,
      )
    }

    return {
      ok: true,
      action: preparation.action,
      message: preparation.message,
    }
  }

  private async flush(): Promise<void> {
    await this.commitQueue
    await this.store.flush()
  }

  private findAgent(agentId: string): AgentConfig {
    const agent = this.store.current.agents.find((item) => item.id === agentId)
    if (!agent) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Agent not found.')
    return agent
  }

  private requireLedger(): TaskLedger {
    if (!this.ledger) throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'Task ledger is not ready.')
    return this.ledger
  }

  private requireCommands(): TaskCommandService {
    if (!this.commands) throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'Task command service is not ready.')
    return this.commands
  }

  private requireTaskRuntime(): CoreTaskRuntime {
    if (!this.taskRuntime) {
      throw new CoreRpcException(CORE_RPC_ERROR.ADAPTER_UNAVAILABLE, 'Structured Codex runtime is not available.')
    }
    return this.taskRuntime
  }

  private requireRemoteManager(): CoreRemoteManager {
    if (!this.remoteManager) {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'Remote manager is not ready.')
    }
    return this.remoteManager
  }

  onConnectionClosed(connectionId: string, channel: 'desktop' | 'gateway'): void {
    if (channel === 'gateway') this.remoteManager?.closeConnection(connectionId)
  }

  private async withRuntime<T>(operation: () => T | Promise<T>): Promise<T> {
    try {
      return await operation()
    } catch (error) {
      if (error instanceof CoreRpcException) throw error
      throw new CoreRpcException(
        CORE_RPC_ERROR.NOT_ACTIONABLE,
        error instanceof Error ? error.message : 'The local task runtime rejected this action.',
      )
    }
  }
}
