import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  AgentConfig,
  ConsoleState,
  DiscoveredItem,
  ProcessInfo,
  RuntimeAgent,
  RuntimeSnapshot,
  TmuxPaneInfo,
} from '../../shared/types'
import { isAiCliKind } from '../../shared/types'
import type {
  RemoteHistoryDirection,
  RemoteHistoryFilter,
  RemoteHistoryProvider,
  RemoteMessageDocumentSelector,
} from '../../shared/remote-protocol'
import { classifyProcess, inferStatus, suggestedPresentation } from './classification'
import { AiSessionInspector } from './ai-session-inspector'
import type { SessionHistoryPage } from './session-history-reader'
import type { SessionMessageDocumentChunk } from './ai-session-inspector'
import { SystemManager } from './system-manager'

const execFileAsync = promisify(execFile)
const ANSI_PATTERN = /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g

export interface SavedAiSessionReference {
  provider: 'codex' | 'claude' | 'antigravity'
  sessionId: string
}

export type SavedAiSessionProvider = (agentId: string) => SavedAiSessionReference | null

function cleanOutput(value: string): string {
  return value.replace(ANSI_PATTERN, '').replace(/\r/g, '').trim()
}

function lastMeaningfulLine(value: string): string {
  const lines = cleanOutput(value)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^[─━═\s]+$/.test(line))
  return (lines.at(-1) ?? '').slice(-500)
}

export function parsePsOutput(output: string): ProcessInfo[] {
  const processes: ProcessInfo[] = []
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/)
    if (!match) continue
    const [, pid, ppid, cpu, memory, runtime, state, tty, command, args] = match
    processes.push({
      pid: Number(pid),
      ppid: Number(ppid),
      cpu: Number(cpu) || 0,
      memory: Number(memory) || 0,
      runtimeSeconds: Number(runtime) || 0,
      processState: state,
      tty,
      command,
      args: args || command,
      cwd: '',
      kind: classifyProcess(command, args || command, tty),
    })
  }
  return processes
}

export function parseTmuxOutput(output: string): TmuxPaneInfo[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [session, window, paneId, panePid, currentCommand, cwd, active, dead, activityAt] = line.split('\t')
      return {
        session: session ?? '',
        window: window ?? '',
        paneId: paneId ?? '',
        panePid: Number(panePid) || 0,
        currentCommand: currentCommand ?? '',
        cwd: cwd ?? '',
        active: active === '1',
        dead: dead === '1',
        activityAt: Number(activityAt) || 0,
        lastOutput: '',
      }
    })
    .filter((pane) => pane.session && pane.paneId)
}

async function readCwd(pid: number): Promise<string> {
  try {
    return await fs.readlink(`/proc/${pid}/cwd`)
  } catch {
    return ''
  }
}

async function readFileTail(filePath: string, bytes = 16_384): Promise<string> {
  if (!filePath) return ''
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const stats = await handle.stat()
    const length = Math.min(bytes, stats.size)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, Math.max(0, stats.size - length))
    return buffer.toString('utf8')
  } catch {
    return ''
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

function safeRegex(pattern: string): RegExp | null {
  if (!pattern) return null
  try {
    return new RegExp(pattern, 'i')
  } catch {
    return null
  }
}

function commandToken(command: string): string {
  const raw = command.trim().split(/\s+/)[0] ?? ''
  return path.basename(raw).replace(/^['"]|['"]$/g, '')
}

function processDescendants(rootPid: number, processes: ProcessInfo[]): ProcessInfo[] {
  const children = new Map<number, ProcessInfo[]>()
  for (const processInfo of processes) {
    const siblings = children.get(processInfo.ppid) ?? []
    siblings.push(processInfo)
    children.set(processInfo.ppid, siblings)
  }
  const result: ProcessInfo[] = []
  const queue = [...(children.get(rootPid) ?? [])]
  const seen = new Set<number>()
  while (queue.length) {
    const next = queue.shift()!
    if (seen.has(next.pid)) continue
    seen.add(next.pid)
    result.push(next)
    queue.push(...(children.get(next.pid) ?? []))
  }
  return result
}

function bestPaneProcess(pane: TmuxPaneInfo, processes: ProcessInfo[]): ProcessInfo | null {
  const root = processes.find((item) => item.pid === pane.panePid) ?? null
  // tmux may start an AI CLI with `exec`, making the provider process the pane
  // root itself. Prefer that exact process before looking at descendants: an
  // AI CLI commonly owns MCP servers, Node REPLs, and code-mode helpers, and
  // selecting one of those children loses the provider transcript descriptor.
  if (root && isAiCliKind(root.kind)) return root
  const descendants = processDescendants(pane.panePid, processes)
  const aiCli = descendants
    .filter((item) => isAiCliKind(item.kind))
    .sort((a, b) => a.pid - b.pid)
  if (aiCli.length) return aiCli[0]
  const preferred = descendants
    .filter((item) => item.kind && item.kind !== 'terminal' && item.kind !== 'tmux')
    .sort((a, b) => b.cpu - a.cpu || b.pid - a.pid)
  return preferred[0] ?? descendants.at(-1) ?? root
}

function matchesWorkingDirectory(processInfo: ProcessInfo, agent: AgentConfig): boolean {
  if (!agent.cwd || !processInfo.cwd) return true
  return path.resolve(processInfo.cwd) === path.resolve(agent.cwd)
}

function findAgentProcess(
  agent: AgentConfig,
  processes: ProcessInfo[],
  panes: TmuxPaneInfo[],
): { processInfo: ProcessInfo | null; pane: TmuxPaneInfo | null } {
  if (agent.tmuxSession) {
    const pane = panes.find((item) => item.session === agent.tmuxSession) ?? null
    return { processInfo: pane ? bestPaneProcess(pane, processes) : null, pane }
  }
  if (agent.pid) {
    const processInfo = processes.find((item) => item.pid === agent.pid) ?? null
    if (processInfo) {
      const matcher = safeRegex(agent.matchPattern)
      const token = commandToken(agent.command)
      const kindMatches = agent.kind === 'process' || !processInfo.kind || processInfo.kind === agent.kind
      const commandMatches = matcher
        ? matcher.test(`${processInfo.command} ${processInfo.args}`)
        : token
          ? path.basename(processInfo.command) === token
          : kindMatches
      if (kindMatches && commandMatches && matchesWorkingDirectory(processInfo, agent)) {
        return { processInfo, pane: null }
      }
    }
  }
  const matcher = safeRegex(agent.matchPattern)
  if (matcher) {
    const candidates = processes.filter(
      (item) => matcher.test(`${item.command} ${item.args}`) && matchesWorkingDirectory(item, agent),
    )
    if (candidates.length) return { processInfo: candidates.sort((a, b) => b.pid - a.pid)[0], pane: null }
  }
  const token = commandToken(agent.command)
  if (token) {
    const candidate = processes.find(
      (item) => path.basename(item.command) === token && matchesWorkingDirectory(item, agent),
    )
    if (candidate) return { processInfo: candidate, pane: null }
  }
  return { processInfo: null, pane: null }
}

function isPotentialMatch(processInfo: ProcessInfo, state: ConsoleState): boolean {
  if (isAiCliKind(processInfo.kind)) return true
  return state.agents.some((agent) => {
    if (agent.pid === processInfo.pid) return true
    const matcher = safeRegex(agent.matchPattern)
    if (matcher?.test(`${processInfo.command} ${processInfo.args}`)) return true
    const token = commandToken(agent.command)
    return Boolean(
      (agent.kind === 'process' || processInfo.kind === agent.kind)
      && (!token || path.basename(processInfo.command) === token),
    )
  })
}

async function listProcesses(state: ConsoleState): Promise<ProcessInfo[]> {
  const uid = typeof process.getuid === 'function' ? String(process.getuid()) : process.env.USER ?? ''
  const { stdout } = await execFileAsync(
    'ps',
    ['-u', uid, '-o', 'pid=,ppid=,pcpu=,pmem=,etimes=,stat=,tty=,comm=,args=', '--no-headers'],
    { timeout: 3_000, maxBuffer: 4_000_000 },
  )
  const processes = parsePsOutput(stdout)
  await Promise.all(
    processes.filter((item) => isPotentialMatch(item, state)).map(async (item) => {
      item.cwd = await readCwd(item.pid)
    }),
  )
  return processes
}

async function listTmuxPanes(enabled: boolean, captureSessions: Set<string> | null): Promise<TmuxPaneInfo[]> {
  if (!enabled) return []
  try {
    const format = [
      '#{session_name}',
      '#{window_name}',
      '#{pane_id}',
      '#{pane_pid}',
      '#{pane_current_command}',
      '#{pane_current_path}',
      '#{pane_active}',
      '#{pane_dead}',
      '#{pane_activity}',
    ].join('\t')
    const { stdout } = await execFileAsync('tmux', ['list-panes', '-a', '-F', format], {
      timeout: 2_500,
      maxBuffer: 1_000_000,
    })
    const panes = parseTmuxOutput(stdout)
    await Promise.all(
      panes.map(async (pane) => {
        if (captureSessions && !captureSessions.has(pane.session)) return
        try {
          const { stdout: paneOutput } = await execFileAsync(
            'tmux',
            ['capture-pane', '-p', '-t', pane.paneId, '-S', '-30'],
            { timeout: 1_500, maxBuffer: 300_000 },
          )
          pane.lastOutput = paneOutput
        } catch {
          pane.lastOutput = ''
        }
      }),
    )
    return panes
  } catch {
    return []
  }
}

function displayName(processInfo: ProcessInfo): string {
  const location = processInfo.cwd ? path.basename(processInfo.cwd) : ''
  switch (processInfo.kind) {
    case 'codex':
      return location ? `Codex · ${location}` : 'Codex'
    case 'claude':
      return location ? `Claude · ${location}` : 'Claude'
    case 'antigravity':
      return location ? `Antigravity · ${location}` : 'Antigravity'
    case 'backend':
      return location ? `Backend · ${location}` : 'Backend'
    case 'worker':
      return location ? `Worker · ${location}` : 'Worker'
    case 'python':
      return location ? `Python · ${location}` : 'Python'
    case 'node':
      return location ? `Node · ${location}` : 'Node'
    case 'terminal': {
      const command = path.basename(processInfo.command) || 'Terminal'
      return location ? `${command} · ${location}` : command
    }
    case 'process': {
      const command = path.basename(processInfo.command) || `Process ${processInfo.pid}`
      return location ? `${command} · ${location}` : command
    }
    default:
      return processInfo.command || `Process ${processInfo.pid}`
  }
}

const KEYWORD_STOPWORDS = new Set([
  'agent', 'console', 'terminal', 'process', 'command', 'bash', 'zsh', 'fish', 'shell',
  'node', 'python', 'codex', 'claude', 'antigravity', 'agy', 'tmux', 'usr', 'bin', 'home', 'opt', 'local', 'dev',
  'run', 'start', 'serve', 'main', 'index', 'request', 'user', 'true', 'false', 'null', 'undefined',
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'ready', 'waiting', 'running',
])

export function extractProcessKeywords(...values: Array<string | null | undefined>): string[] {
  const keywords: string[] = []
  const seen = new Set<string>()
  const add = (candidate: string) => {
    const clean = candidate.replace(/^[-_.]+|[-_.]+$/g, '').slice(0, 32)
    const normalized = clean.toLocaleLowerCase()
    if (clean.length < 2 || /^\d+$/.test(clean) || KEYWORD_STOPWORDS.has(normalized) || seen.has(normalized)) return
    seen.add(normalized)
    keywords.push(clean)
  }

  for (const value of values) {
    if (!value || keywords.length >= 8) continue
    const tokens = value.match(/[\p{Script=Han}]{2,16}|[\p{L}][\p{L}\p{N}._-]{1,31}/gu) ?? []
    for (const token of tokens) {
      add(token)
      if (/[-_.]/.test(token)) {
        for (const part of token.split(/[-_.]+/)) add(part)
      }
      if (keywords.length >= 8) break
    }
  }
  return keywords.slice(0, 8)
}

export function buildDiscovered(
  processes: ProcessInfo[],
  panes: TmuxPaneInfo[],
  configuredAgents: RuntimeAgent[],
): DiscoveredItem[] {
  const configuredPids = new Set(configuredAgents.map((agent) => agent.pid).filter((pid): pid is number => Boolean(pid)))
  const configuredSessions = new Set(configuredAgents.map((agent) => agent.tmuxSession).filter(Boolean))
  // tmux session groups can expose the same globally unique pane through more
  // than one session name (for example both "codex" and "codex-36"). Treat the
  // pane as the process identity: a configured alias hides every linked alias,
  // and an unconfigured linked pane is offered only once in discovery.
  const configuredPaneIds = new Set(
    panes.filter((pane) => configuredSessions.has(pane.session)).map((pane) => pane.paneId),
  )
  const seenPaneIds = new Set<string>()
  const paneProcessPids = new Set<number>()
  const discovered: DiscoveredItem[] = []

  for (const pane of panes) {
    const processInfo = bestPaneProcess(pane, processes)
    const paneKind = isAiCliKind(processInfo?.kind)
      ? processInfo.kind
      : classifyProcess(pane.currentCommand, pane.currentCommand, pane.paneId)
    if (!isAiCliKind(paneKind)) continue
    if (processInfo) {
      paneProcessPids.add(processInfo.pid)
      for (const descendant of processDescendants(pane.panePid, processes)) paneProcessPids.add(descendant.pid)
    }
    if (
      configuredPaneIds.has(pane.paneId)
      || seenPaneIds.has(pane.paneId)
      || Boolean(processInfo && configuredPids.has(processInfo.pid))
    ) continue
    seenPaneIds.add(pane.paneId)
    const presentation = suggestedPresentation(paneKind)
    const providerName = paneKind === 'codex' ? 'Codex' : paneKind === 'claude' ? 'Claude' : 'Antigravity'
    const name = `${providerName} · ${pane.session}`
    discovered.push({
      id: `tmux-${pane.session}-${pane.paneId.replace('%', '')}`,
      name,
      suggestedName: name,
      ...presentation,
      kind: paneKind,
      pid: processInfo?.pid ?? pane.panePid,
      ppid: processInfo?.ppid ?? null,
      cpu: processInfo?.cpu ?? 0,
      memory: processInfo?.memory ?? 0,
      runtimeSeconds: processInfo?.runtimeSeconds ?? 0,
      command: processInfo?.command ?? pane.currentCommand,
      args: processInfo?.args ?? pane.currentCommand,
      cwd: pane.cwd || processInfo?.cwd || '',
      tmuxSession: pane.session,
      terminalTitle: `${presentation.emoji} ${name}`,
      lastOutput: lastMeaningfulLine(pane.lastOutput),
      status: inferStatus(processInfo, pane.lastOutput, paneKind, null, pane.activityAt),
      keywords: extractProcessKeywords(
        path.basename(pane.cwd || processInfo?.cwd || ''),
        pane.session,
        pane.window,
        lastMeaningfulLine(pane.lastOutput),
        processInfo?.command,
        processInfo?.args,
      ),
    })
  }

  for (const processInfo of processes) {
    const interactiveTty = Boolean(processInfo.tty && processInfo.tty !== '?' && processInfo.tty !== '-')
    if (
      !isAiCliKind(processInfo.kind)
      || !interactiveTty
      || configuredPids.has(processInfo.pid)
      || paneProcessPids.has(processInfo.pid)
    ) continue
    const presentation = suggestedPresentation(processInfo.kind)
    const name = displayName(processInfo)
    discovered.push({
      id: `process-${processInfo.pid}`,
      name,
      suggestedName: name,
      ...presentation,
      kind: processInfo.kind,
      pid: processInfo.pid,
      ppid: processInfo.ppid,
      cpu: processInfo.cpu,
      memory: processInfo.memory,
      runtimeSeconds: processInfo.runtimeSeconds,
      command: processInfo.command,
      args: processInfo.args,
      cwd: processInfo.cwd,
      tmuxSession: '',
      terminalTitle: `${presentation.emoji} ${name}`,
      lastOutput: processInfo.args.slice(-500),
      status: inferStatus(processInfo, '', processInfo.kind),
      keywords: extractProcessKeywords(
        path.basename(processInfo.cwd),
        processInfo.command,
        processInfo.args,
      ),
    })
  }
  return discovered.sort((a, b) => b.cpu - a.cpu)
}

async function enrichDiscoveredAiSessions(
  discovered: DiscoveredItem[],
  processes: ProcessInfo[],
  aiSessions: AiSessionInspector,
): Promise<DiscoveredItem[]> {
  const claudeProcessesByCwd = new Map<string, number>()
  for (const processInfo of processes) {
    if (processInfo.kind !== 'claude' || !processInfo.cwd) continue
    const cwd = path.resolve(processInfo.cwd)
    claudeProcessesByCwd.set(cwd, (claudeProcessesByCwd.get(cwd) ?? 0) + 1)
  }

  return Promise.all(discovered.map(async (item) => {
    const processInfo = item.pid ? processes.find((candidate) => candidate.pid === item.pid) : null
    if (!processInfo || !isAiCliKind(processInfo.kind)) return item
    const runtime = await aiSessions.inspectRuntime(
      processInfo,
      processInfo.kind !== 'claude'
        || !processInfo.cwd
        || (claudeProcessesByCwd.get(path.resolve(processInfo.cwd)) ?? 0) <= 1,
    )
    if (!runtime) return item
    return {
      ...item,
      status: inferStatus(processInfo, item.lastOutput, item.kind, null, 0, runtime.taskActive),
      lastOutput: runtime.summary.latestPrompt || item.lastOutput,
      keywords: extractProcessKeywords(
        runtime.summary.latestPrompt,
        runtime.summary.firstPrompt,
        ...item.keywords,
      ),
    }
  }))
}

async function buildRuntimeAgents(
  state: ConsoleState,
  processes: ProcessInfo[],
  panes: TmuxPaneInfo[],
  aiSessions: AiSessionInspector,
  savedSession: SavedAiSessionProvider,
): Promise<RuntimeAgent[]> {
  const capturedAt = new Date().toISOString()
  const claudeProcessesByCwd = new Map<string, number>()
  for (const processInfo of processes) {
    if (processInfo.kind !== 'claude' || !processInfo.cwd) continue
    const cwd = path.resolve(processInfo.cwd)
    claudeProcessesByCwd.set(cwd, (claudeProcessesByCwd.get(cwd) ?? 0) + 1)
  }
  return Promise.all(
    state.agents.map(async (agent) => {
      const { processInfo, pane } = findAgentProcess(agent, processes, panes)
      const logOutput = await readFileTail(agent.logPath)
      const rawOutput = logOutput || pane?.lastOutput || ''
      const liveAiRuntime = isAiCliKind(agent.kind) && processInfo
        ? await aiSessions.inspectRuntime(
            processInfo,
            processInfo.kind !== 'claude'
              || !processInfo.cwd
              || (claudeProcessesByCwd.get(path.resolve(processInfo.cwd)) ?? 0) <= 1,
          )
        : null
      const saved = isAiCliKind(agent.kind) ? savedSession(agent.id) : null
      const matchingSaved = saved?.provider === agent.kind ? saved : null
      const savedSessionId = matchingSaved?.sessionId ?? null
      const savedAiRuntime = !liveAiRuntime
        && matchingSaved
        ? await aiSessions.inspectSession(matchingSaved.provider, matchingSaved.sessionId)
        : null
      const aiRuntime = liveAiRuntime ?? savedAiRuntime
      const detectedPid = processInfo
        && (!isAiCliKind(agent.kind) || processInfo.kind === agent.kind)
        ? processInfo.pid
        : null
      return {
        ...agent,
        detectedPid,
        pid: processInfo?.pid ?? agent.pid ?? null,
        cpu: processInfo?.cpu ?? 0,
        memory: processInfo?.memory ?? 0,
        runtimeSeconds: processInfo?.runtimeSeconds ?? 0,
        status: inferStatus(
          processInfo,
          rawOutput,
          agent.kind,
          agent.statusOverride,
          pane?.activityAt,
          aiRuntime?.taskActive ?? null,
        ),
        lastUpdated: capturedAt,
        lastOutput: lastMeaningfulLine(rawOutput) || (processInfo ? processInfo.args.slice(-500) : 'No live process matched'),
        processName: processInfo?.command ?? '',
        processState: processInfo?.processState ?? '',
        terminalOpen: false,
        aiSession: aiRuntime?.summary ?? null,
        // Only a live, exact association may refresh the durable recovery
        // binding. A stored-session fallback is for card metadata and must not
        // make an old identifier look newly observed.
        aiSessionId: liveAiRuntime?.sessionId ?? null,
        recoverySessionId: liveAiRuntime?.sessionId ?? savedSessionId,
      }
    }),
  )
}

export class ProcessMonitor {
  private timer: NodeJS.Timeout | null = null
  private scanPromise: Promise<RuntimeSnapshot> | null = null
  private rescanRequested = false
  private rescanWithDiscovery = false
  private activeClients = 0
  private snapshot: RuntimeSnapshot | null = null
  private readonly aiSessions = new AiSessionInspector()
  private readonly listeners = new Set<(snapshot: RuntimeSnapshot) => void>()

  constructor(
    private readonly stateProvider: () => ConsoleState,
    private readonly system: SystemManager,
    private readonly savedSession: SavedAiSessionProvider = () => null,
  ) {}

  start(): void {
    this.stop()
    const configured = this.stateProvider().settings.scanIntervalMs
    const interval = this.activeClients > 0 ? configured : Math.max(configured, 30_000)
    this.timer = setInterval(() => void this.scan(this.activeClients > 0), interval)
    this.timer.unref()
  }

  restart(): void {
    this.start()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  subscribe(listener: (snapshot: RuntimeSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setActiveClients(count: number): void {
    const next = Math.max(0, Math.floor(count))
    if ((this.activeClients > 0) === (next > 0)) {
      this.activeClients = next
      return
    }
    this.activeClients = next
    this.restart()
    if (next > 0) void this.scan(true).catch(() => undefined)
  }

  get current(): RuntimeSnapshot | null {
    return this.snapshot ? structuredClone(this.snapshot) : null
  }

  historyPage(
    provider: RemoteHistoryProvider,
    sessionId: string,
    cursor: number | null,
    limit: number,
    direction: RemoteHistoryDirection = 'backward',
    filter: RemoteHistoryFilter = 'all',
    query: string | null = null,
  ): Promise<SessionHistoryPage | null> {
    return this.aiSessions.historyPage(provider, sessionId, cursor, limit, direction, filter, query)
  }

  messageDocument(
    provider: RemoteHistoryProvider,
    sessionId: string,
    selector: RemoteMessageDocumentSelector,
    cursor: number,
  ): Promise<SessionMessageDocumentChunk | null> {
    return this.aiSessions.messageDocument(provider, sessionId, selector, cursor)
  }

  async scan(includeDiscovery = this.activeClients > 0): Promise<RuntimeSnapshot> {
    if (this.scanPromise) {
      this.rescanRequested = true
      this.rescanWithDiscovery = this.rescanWithDiscovery || includeDiscovery
      return this.scanPromise
    }
    this.rescanRequested = true
    this.rescanWithDiscovery = includeDiscovery
    this.scanPromise = this.drainScans().finally(() => {
      this.scanPromise = null
    })
    return this.scanPromise
  }

  private async drainScans(): Promise<RuntimeSnapshot> {
    let latest: RuntimeSnapshot | null = null
    while (this.rescanRequested) {
      const includeDiscovery = this.rescanWithDiscovery
      this.rescanRequested = false
      this.rescanWithDiscovery = false
      const snapshot = await this.performScan(includeDiscovery)
      this.snapshot = snapshot
      for (const listener of this.listeners) listener(structuredClone(snapshot))
      latest = snapshot
    }
    if (!latest) throw new Error('Process scan queue finished without a snapshot.')
    return structuredClone(latest)
  }

  private async performScan(includeDiscovery: boolean): Promise<RuntimeSnapshot> {
    const state = this.stateProvider()
    const capabilities = await this.system.getCapabilities()
    let scanError: string | null = null
    let processes: ProcessInfo[] = []
    try {
      processes = await listProcesses(state)
    } catch (error) {
      scanError = error instanceof Error ? error.message : String(error)
    }
    const configuredSessions = new Set(state.agents.map((agent) => agent.tmuxSession).filter(Boolean))
    const panes = await listTmuxPanes(capabilities.tmux, includeDiscovery ? null : configuredSessions)
    const agents = await buildRuntimeAgents(state, processes, panes, this.aiSessions, this.savedSession)
    const discovered = includeDiscovery
      ? await enrichDiscoveredAiSessions(buildDiscovered(processes, panes, agents), processes, this.aiSessions)
      : []
    return {
      capturedAt: new Date().toISOString(),
      agents,
      discovered,
      capabilities,
      scanError,
    }
  }
}
