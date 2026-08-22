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
  type CoreHandlerMethod,
  type CorePreparedAgent,
  type CorePreparedProject,
  type CoreRequestContext,
} from '../shared/core-protocol'
import type { ActionResult, AgentConfig, CoreHealth, RuntimeAgent, RuntimeSnapshot } from '../shared/types'
import type {
  RemoteAgentHistoryPage,
  RemoteAgentRecoveryResult,
  RemoteCapabilities,
  RemoteEventsParams,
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
import { SessionRecoveryResolver } from './services/session-recovery-resolver'
import { SessionManager } from './services/session-manager'
import { StateStore, stateRevision } from './services/state-store'
import { commandExists, SystemManager } from './services/system-manager'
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

export class ConsoleCore {
  private readonly store: StateStore
  private readonly system = new SystemManager()
  private readonly sessions = new SessionManager()
  private readonly sessionRecovery: Pick<SessionRecoveryResolver, 'resolve'>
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
        history: (agentId, before, limit) => this.remoteHistory(agentId, before, limit),
        task: (taskId) => {
          const task = this.requireLedger().getTask(taskId)
          if (!task) throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'Task not found.')
          return remoteTaskView(task)
        },
        events: (params) => this.remoteEvents(params),
        recoverAgent: (agentId, effectGuard) => this.recoverRemoteAgent(agentId, effectGuard),
        message: (params, effectGuard) => this.requireCommands().message(params, effectGuard),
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
    before: number | null,
    limit: number,
  ): Promise<RemoteAgentHistoryPage> {
    const agent = this.findAgent(agentId)
    if (agent.kind !== 'codex' && agent.kind !== 'claude' && agent.kind !== 'antigravity') {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_ACTIONABLE, 'This Agent does not have provider transcript history.')
    }
    if (before != null && (!Number.isSafeInteger(before) || before < 0)) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'History cursor is invalid.')
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) {
      throw new CoreRpcException(CORE_RPC_ERROR.INVALID_PARAMS, 'History page size is invalid.')
    }

    const detail = this.remoteAgent(agentId)
    const binding = detail.agent.sessionId
      ? { provider: agent.kind, sessionId: detail.agent.sessionId }
      : await this.resolveRecoveryBinding(agent)
    if (!binding || binding.provider !== agent.kind) {
      throw new CoreRpcException(CORE_RPC_ERROR.NOT_FOUND, 'No verified provider transcript is available for this Agent.')
    }
    const page = await this.monitor.historyPage(agent.kind, binding.sessionId, before, limit)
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
    // task. Wait briefly for the monitor and ledger to prove that binding so
    // the phone can refresh straight into the replacement task.
    for (let attempt = 0; attempt < 16; attempt += 1) {
      await this.monitor.scan(false)
      await this.snapshotQueue
      const runtime = this.monitor.current?.agents.find((item) => item.id === agent.id)
      const task = this.requireLedger().getActiveTaskForAgent(agent.id)
      if (runtime && task && this.remoteCapabilities(runtime, task).terminal) break
      if (attempt < 15) await delay(250)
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
