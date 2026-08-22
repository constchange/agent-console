import { promises as fs } from 'node:fs'
import type { Dirent } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AiSessionSummary, ProcessInfo } from '../../shared/types'
import type { RemoteHistoryProvider } from '../../shared/remote-protocol'
import { CodexSessionInspector } from './codex-session-inspector'
import { readSessionHistoryPage, type SessionHistoryPage } from './session-history-reader'

const HEAD_BYTES = 2 * 1024 * 1024
const TAIL_BYTES = 4 * 1024 * 1024
const METADATA_BYTES = 256 * 1024
const SESSION_ID_PATTERN = /^[a-f0-9-]{16,64}$/i
const SYNTHETIC_CONTEXT_BLOCK = /<(environment_context|permissions|permissions_instructions|collaboration_mode|apps_instructions|plugins_instructions|skills_instructions|system-reminder)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi

export interface AiRuntimeSession {
  summary: AiSessionSummary
  sessionId: string | null
  /** `null` means that the provider did not expose a lifecycle signal. */
  taskActive: boolean | null
}

interface FileSnapshot {
  size: number
  modifiedAt: number
  head: string
  tail: string
}

interface CachedInspection {
  size: number
  modifiedAt: number
  value: AiRuntimeSession
}

interface SessionPart {
  sessionId: string | null
  createdAt: string | null
  workingDirectory: string
  firstPrompt: string
  latestPrompt: string
  lastCompletedResponse: string
  taskActive: boolean | null
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function normalizedText(value: string): string {
  return value
    .replace(SYNTHETIC_CONTEXT_BLOCK, ' ')
    .replace(/<\/?[a-zA-Z][^>]{0,160}>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function firstCharacters(value: string, count: number): string {
  return Array.from(value).slice(0, count).join('')
}

function lastCharacters(value: string, count: number): string {
  return Array.from(value).slice(-count).join('')
}

function validTimestamp(value: unknown): string | null {
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return value
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const milliseconds = value < 10_000_000_000 ? value * 1_000 : value
    const timestamp = new Date(milliseconds)
    return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null
  }
  return null
}

function messageContent(value: unknown, includeToolResults = false): string {
  if (typeof value === 'string') return normalizedText(value)
  if (!Array.isArray(value)) return ''
  return normalizedText(value.map((entry) => {
    const item = objectValue(entry)
    if (!item) return ''
    if (!includeToolResults && item.type === 'tool_result') return ''
    if (typeof item.text === 'string') return item.text
    if (typeof item.input_text === 'string') return item.input_text
    if (typeof item.output_text === 'string') return item.output_text
    return ''
  }).join(' '))
}

function emptyPart(): SessionPart {
  return {
    sessionId: null,
    createdAt: null,
    workingDirectory: '',
    firstPrompt: '',
    latestPrompt: '',
    lastCompletedResponse: '',
    taskActive: null,
  }
}

function mergeParts(head: SessionPart, tail: SessionPart): AiRuntimeSession {
  return {
    summary: {
      createdAt: head.createdAt ?? tail.createdAt,
      workingDirectory: head.workingDirectory || tail.workingDirectory,
      firstPrompt: firstCharacters(head.firstPrompt || tail.firstPrompt, 50),
      latestPrompt: firstCharacters(tail.latestPrompt || head.latestPrompt, 50),
      lastCompletedResponse: lastCharacters(
        tail.lastCompletedResponse || head.lastCompletedResponse,
        50,
      ),
      goal: '',
    },
    sessionId: head.sessionId ?? tail.sessionId,
    taskActive: tail.taskActive ?? head.taskActive,
  }
}

function emptyRuntime(sessionId: string, createdAt: string | null = null): AiRuntimeSession {
  return {
    summary: {
      createdAt,
      workingDirectory: '',
      firstPrompt: '',
      latestPrompt: '',
      lastCompletedResponse: '',
      goal: '',
    },
    sessionId,
    taskActive: null,
  }
}

async function readHeadAndTail(filePath: string): Promise<FileSnapshot | null> {
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const stats = await handle.stat()
    if (!stats.isFile()) return null
    const headLength = Math.min(HEAD_BYTES, stats.size)
    const headBuffer = Buffer.alloc(headLength)
    await handle.read(headBuffer, 0, headLength, 0)
    let head = headBuffer.toString('utf8')
    if (stats.size > headLength) head = head.slice(0, head.lastIndexOf('\n') + 1)

    let tail = ''
    if (stats.size > HEAD_BYTES) {
      const tailStart = Math.max(0, stats.size - TAIL_BYTES)
      const readStart = Math.max(0, tailStart - 1)
      const tailLength = stats.size - readStart
      const tailBuffer = Buffer.alloc(tailLength)
      await handle.read(tailBuffer, 0, tailLength, readStart)
      tail = tailBuffer.toString('utf8')
      if (readStart > 0) {
        const firstBreak = tail.indexOf('\n')
        tail = firstBreak >= 0 ? tail.slice(firstBreak + 1) : ''
      }
    }
    return { size: stats.size, modifiedAt: stats.mtimeMs, head, tail }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

async function fileVersion(filePath: string): Promise<{ size: number; modifiedAt: number } | null> {
  try {
    const stats = await fs.stat(filePath)
    return stats.isFile() ? { size: stats.size, modifiedAt: stats.mtimeMs } : null
  } catch {
    return null
  }
}

function isInside(candidate: string, root: string): boolean {
  return candidate.startsWith(`${root}${path.sep}`)
}

async function descriptorTargets(procRoot: string, pid: number): Promise<string[]> {
  const descriptorDirectory = path.join(procRoot, String(pid), 'fd')
  let descriptors: string[]
  try {
    descriptors = await fs.readdir(descriptorDirectory)
  } catch {
    return []
  }
  const targets = await Promise.all(descriptors.map(async (descriptor) => {
    try {
      const target = await fs.readlink(path.join(descriptorDirectory, descriptor))
      if (!target || target.endsWith(' (deleted)')) return null
      return path.resolve(path.isAbsolute(target) ? target : path.join(descriptorDirectory, target))
    } catch {
      return null
    }
  }))
  return targets.filter((target): target is string => Boolean(target))
}

async function processEnvironmentValue(procRoot: string, pid: number, key: string): Promise<string | null> {
  try {
    const environment = await fs.readFile(path.join(procRoot, String(pid), 'environ'))
    for (const entry of environment.toString('utf8').split('\0')) {
      if (entry.startsWith(`${key}=`)) return entry.slice(key.length + 1)
    }
  } catch {
    // Process environment access can be disabled by hidepid or another user.
  }
  return null
}

function argumentSessionId(args: string, longNames: string[], shortName = ''): string | null {
  for (const name of longNames) {
    const match = args.match(new RegExp(`(?:^|\\s)--${name}(?:=|\\s+)([a-f0-9-]{16,64})(?=\\s|$)`, 'i'))
    if (match && SESSION_ID_PATTERN.test(match[1])) return match[1]
  }
  if (shortName) {
    const match = args.match(new RegExp(`(?:^|\\s)-${shortName}\\s+([a-f0-9-]{16,64})(?=\\s|$)`, 'i'))
    if (match && SESSION_ID_PATTERN.test(match[1])) return match[1]
  }
  return null
}

function claudePart(value: string): SessionPart {
  const summary = emptyPart()
  let latestAssistantResponse = ''
  for (const line of value.split('\n')) {
    if (!line.trim()) continue
    let record: Record<string, unknown> | null = null
    try {
      record = objectValue(JSON.parse(line))
    } catch {
      continue
    }
    if (!record) continue
    const message = objectValue(record.message)
    const sessionId = typeof record.sessionId === 'string' ? record.sessionId : null
    if (!summary.sessionId && sessionId && SESSION_ID_PATTERN.test(sessionId)) summary.sessionId = sessionId
    summary.createdAt ??= validTimestamp(record.timestamp)
    if (!summary.workingDirectory && typeof record.cwd === 'string') summary.workingDirectory = record.cwd

    if (record.type === 'user' && message?.role === 'user' && record.isMeta !== true) {
      const prompt = messageContent(message.content)
      if (!prompt) continue
      if (!summary.firstPrompt) summary.firstPrompt = prompt
      summary.latestPrompt = prompt
      summary.taskActive = true
      continue
    }

    if (record.type === 'assistant' && message?.role === 'assistant') {
      const response = messageContent(message.content)
      if (response) latestAssistantResponse = response
      const stopReason = typeof message.stop_reason === 'string' ? message.stop_reason : ''
      if (stopReason && stopReason !== 'tool_use') {
        if (response) summary.lastCompletedResponse = response
        summary.taskActive = false
      } else {
        summary.taskActive = true
      }
      continue
    }

    const subtype = typeof record.subtype === 'string' ? record.subtype : ''
    if (record.type === 'system' && /turn_duration|turn_complete|stop_hook/i.test(subtype)) {
      if (latestAssistantResponse) summary.lastCompletedResponse = latestAssistantResponse
      summary.taskActive = false
    }
  }
  return summary
}

export interface ClaudeSessionInspectorOptions {
  procRoot?: string
  configRoot?: string
}

export class ClaudeSessionInspector {
  private readonly procRoot: string
  private readonly defaultConfigRoot: string
  private readonly cache = new Map<string, CachedInspection>()

  constructor(options: ClaudeSessionInspectorOptions = {}) {
    this.procRoot = path.resolve(options.procRoot ?? '/proc')
    this.defaultConfigRoot = path.resolve(options.configRoot ?? path.join(os.homedir(), '.claude'))
  }

  async inspectRuntime(
    processInfo: Pick<ProcessInfo, 'pid' | 'args' | 'cwd' | 'runtimeSeconds'>,
    allowCwdFallback = true,
  ): Promise<AiRuntimeSession | null> {
    if (!Number.isSafeInteger(processInfo.pid) || processInfo.pid <= 0) return null
    const configuredRoot = await processEnvironmentValue(this.procRoot, processInfo.pid, 'CLAUDE_CONFIG_DIR')
    const configuredPath = configuredRoot?.startsWith('~/')
      ? path.join(os.homedir(), configuredRoot.slice(2))
      : configuredRoot
    const configRoot = configuredPath
      ? path.resolve(path.isAbsolute(configuredPath) ? configuredPath : path.join(processInfo.cwd || os.homedir(), configuredPath))
      : this.defaultConfigRoot
    const projectsRoot = path.join(configRoot, 'projects')
    const sessionPath = await this.findSession(processInfo, projectsRoot, allowCwdFallback)
    if (!sessionPath) {
      const explicitId = argumentSessionId(processInfo.args, ['session-id', 'resume'], 'r')
      return explicitId ? emptyRuntime(explicitId) : null
    }
    return this.inspectFile(sessionPath)
  }

  async inspectSession(sessionIdValue: string): Promise<AiRuntimeSession | null> {
    if (!SESSION_ID_PATTERN.test(sessionIdValue)) return null
    const sessionId = sessionIdValue.toLowerCase()
    const sessionPath = await this.findSessionById(
      path.join(this.defaultConfigRoot, 'projects'),
      sessionId,
    )
    return sessionPath ? this.inspectFile(sessionPath) : emptyRuntime(sessionId)
  }

  /** Resolves only JSONL files beneath Claude's configured projects root. */
  async historyFile(sessionIdValue: string): Promise<string | null> {
    if (!SESSION_ID_PATTERN.test(sessionIdValue)) return null
    return this.findSessionById(
      path.join(this.defaultConfigRoot, 'projects'),
      sessionIdValue.toLowerCase(),
    )
  }

  private async inspectFile(sessionPath: string): Promise<AiRuntimeSession | null> {
    const cached = this.cache.get(sessionPath)
    const version = await fileVersion(sessionPath)
    if (!version) return null
    if (cached && cached.size === version.size && cached.modifiedAt === version.modifiedAt) {
      return structuredClone(cached.value)
    }
    const snapshot = await readHeadAndTail(sessionPath)
    if (!snapshot) return null
    const value = mergeParts(claudePart(snapshot.head), claudePart(snapshot.tail))
    this.cache.set(sessionPath, { size: snapshot.size, modifiedAt: snapshot.modifiedAt, value })
    while (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!)
    return structuredClone(value)
  }

  private async findSession(
    processInfo: Pick<ProcessInfo, 'pid' | 'args' | 'cwd' | 'runtimeSeconds'>,
    projectsRoot: string,
    allowCwdFallback: boolean,
  ): Promise<string | null> {
    const targets = await descriptorTargets(this.procRoot, processInfo.pid)
    const openSession = targets.find((target) => {
      const sessionId = path.basename(target, '.jsonl')
      return path.extname(target) === '.jsonl'
        && SESSION_ID_PATTERN.test(sessionId)
        && isInside(target, projectsRoot)
        && path.dirname(path.dirname(target)) === projectsRoot
    })
    if (openSession) return openSession

    const explicitId = argumentSessionId(processInfo.args, ['session-id', 'resume'], 'r')
    if (explicitId) return this.findSessionById(projectsRoot, explicitId)
    if (!allowCwdFallback || !processInfo.cwd) return null
    return this.findRecentSessionForCwd(projectsRoot, processInfo.cwd, processInfo.runtimeSeconds)
  }

  private async findSessionById(projectsRoot: string, sessionId: string): Promise<string | null> {
    let projectDirectories: Dirent[]
    try {
      projectDirectories = await fs.readdir(projectsRoot, { withFileTypes: true })
    } catch {
      return null
    }
    for (const directory of projectDirectories) {
      if (!directory.isDirectory()) continue
      const candidate = path.join(projectsRoot, directory.name, `${sessionId}.jsonl`)
      try {
        if ((await fs.stat(candidate)).isFile()) return candidate
      } catch {
        // Continue searching other project directories.
      }
    }
    return null
  }

  private async findRecentSessionForCwd(
    projectsRoot: string,
    cwd: string,
    runtimeSeconds: number,
  ): Promise<string | null> {
    const encodedCwd = path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-')
    const projectDirectory = path.join(projectsRoot, encodedCwd)
    let entries: Dirent[]
    try {
      entries = await fs.readdir(projectDirectory, { withFileTypes: true })
    } catch {
      return null
    }
    const processStartedAt = Date.now() - Math.max(0, runtimeSeconds) * 1_000
    const candidates: Array<{ path: string; modifiedAt: number }> = []
    await Promise.all(entries.map(async (entry) => {
      if (!entry.isFile() || path.extname(entry.name) !== '.jsonl') return
      const candidate = path.join(projectDirectory, entry.name)
      try {
        const stats = await fs.stat(candidate)
        if (stats.mtimeMs < processStartedAt - 120_000) return
        const handle = await fs.open(candidate, 'r')
        try {
          const buffer = Buffer.alloc(Math.min(METADATA_BYTES, stats.size))
          await handle.read(buffer, 0, buffer.length, 0)
          const metadata = buffer.toString('utf8').split('\n').find((line) => line.trim())
          const record = metadata ? objectValue(JSON.parse(metadata)) : null
          const recordedCwd = typeof record?.cwd === 'string' ? path.resolve(record.cwd) : ''
          if (recordedCwd === path.resolve(cwd)) candidates.push({ path: candidate, modifiedAt: stats.mtimeMs })
        } finally {
          await handle.close()
        }
      } catch {
        // A transcript may rotate while discovery is running.
      }
    }))
    return candidates.sort((a, b) => b.modifiedAt - a.modifiedAt)[0]?.path ?? null
  }
}

function antigravityPart(value: string): SessionPart {
  const summary = emptyPart()
  for (const line of value.split('\n')) {
    if (!line.trim()) continue
    let record: Record<string, unknown> | null = null
    try {
      record = objectValue(JSON.parse(line))
    } catch {
      continue
    }
    if (!record) continue
    summary.createdAt ??= validTimestamp(record.created_at)
    if (!summary.workingDirectory && typeof record.cwd === 'string') summary.workingDirectory = record.cwd
    const status = typeof record.status === 'string' ? record.status : ''
    if (/running|pending|in_progress/i.test(status)) summary.taskActive = true
    if (/cancelled|canceled|failed|error|killed/i.test(status)) summary.taskActive = false

    if (record.type === 'USER_INPUT' && record.source === 'USER_EXPLICIT') {
      const prompt = typeof record.content === 'string' ? normalizedText(record.content) : ''
      if (!prompt) continue
      if (!summary.firstPrompt) summary.firstPrompt = prompt
      summary.latestPrompt = prompt
      summary.taskActive = true
      continue
    }

    if (record.source !== 'MODEL') continue
    if (record.type === 'PLANNER_RESPONSE') {
      const toolCalls = Array.isArray(record.tool_calls) ? record.tool_calls : []
      if (toolCalls.length > 0) {
        summary.taskActive = true
        continue
      }
      const response = typeof record.content === 'string'
        ? normalizedText(record.content)
        : typeof record.thinking === 'string' ? normalizedText(record.thinking) : ''
      if (response) summary.lastCompletedResponse = response
      summary.taskActive = false
      continue
    }

    // A completed tool result means the harness is about to invoke the model
    // again; the turn is still active until a final planner response arrives.
    summary.taskActive = true
  }
  return summary
}

export interface AntigravitySessionInspectorOptions {
  procRoot?: string
  appDataRoot?: string
  summaryDatabasePath?: string
}

export class AntigravitySessionInspector {
  private readonly procRoot: string
  private readonly appDataRoot: string
  private readonly presenceRoot: string
  private readonly conversationsRoot: string
  private readonly summaryDatabasePath: string
  private readonly cache = new Map<string, CachedInspection>()
  private summaryDatabase: DatabaseSync | null = null

  constructor(options: AntigravitySessionInspectorOptions = {}) {
    this.procRoot = path.resolve(options.procRoot ?? '/proc')
    this.appDataRoot = path.resolve(options.appDataRoot ?? path.join(os.homedir(), '.gemini', 'antigravity-cli'))
    this.presenceRoot = path.join(this.appDataRoot, 'presence')
    this.conversationsRoot = path.join(this.appDataRoot, 'conversations')
    this.summaryDatabasePath = path.resolve(
      options.summaryDatabasePath ?? path.join(this.appDataRoot, 'conversation_summaries.db'),
    )
  }

  async inspectRuntime(processInfo: Pick<ProcessInfo, 'pid' | 'args'>): Promise<AiRuntimeSession | null> {
    if (!Number.isSafeInteger(processInfo.pid) || processInfo.pid <= 0) return null
    const sessionId = await this.findConversationId(processInfo.pid, processInfo.args)
    if (!sessionId) return null
    const value = await this.inspectSession(sessionId)
    if (!value) return null

    const stored = this.readStoredLifecycle(sessionId)
    if (stored?.killed) value.taskActive = false
    else if (stored?.notFullyIdle) value.taskActive = true
    return value
  }

  async inspectSession(sessionIdValue: string): Promise<AiRuntimeSession | null> {
    if (!SESSION_ID_PATTERN.test(sessionIdValue)) return null
    const sessionId = sessionIdValue.toLowerCase()
    const sessionPath = path.join(
      this.appDataRoot,
      'brain',
      sessionId,
      '.system_generated',
      'logs',
      'transcript.jsonl',
    )
    const cached = this.cache.get(sessionPath)
    const version = await fileVersion(sessionPath)
    if (!version) return emptyRuntime(sessionId, await this.sessionCreatedAt(sessionId))
    let value: AiRuntimeSession
    if (cached && cached.size === version.size && cached.modifiedAt === version.modifiedAt) {
      value = structuredClone(cached.value)
    } else {
      const snapshot = await readHeadAndTail(sessionPath)
      if (!snapshot) return null
      value = mergeParts(antigravityPart(snapshot.head), antigravityPart(snapshot.tail))
      value.sessionId = sessionId
      this.cache.set(sessionPath, { size: snapshot.size, modifiedAt: snapshot.modifiedAt, value })
      while (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!)
      value = structuredClone(value)
    }
    return value
  }

  /** Resolves the deterministic provider-owned Antigravity transcript. */
  async historyFile(sessionIdValue: string): Promise<string | null> {
    if (!SESSION_ID_PATTERN.test(sessionIdValue)) return null
    const candidate = path.join(
      this.appDataRoot,
      'brain',
      sessionIdValue.toLowerCase(),
      '.system_generated',
      'logs',
      'transcript.jsonl',
    )
    return await fileVersion(candidate) ? candidate : null
  }

  private async sessionCreatedAt(sessionId: string): Promise<string | null> {
    for (const candidate of [
      path.join(this.conversationsRoot, `${sessionId}.db`),
      path.join(this.appDataRoot, 'brain', sessionId),
      path.join(this.presenceRoot, `${sessionId}.lock`),
    ]) {
      try {
        const stats = await fs.stat(candidate)
        const milliseconds = stats.birthtimeMs > 0 ? stats.birthtimeMs : stats.ctimeMs
        if (Number.isFinite(milliseconds) && milliseconds > 0) return new Date(milliseconds).toISOString()
      } catch {
        // Try the next provider-owned artifact.
      }
    }
    return null
  }

  private async findConversationId(pid: number, args: string): Promise<string | null> {
    const targets = await descriptorTargets(this.procRoot, pid)
    for (const target of targets) {
      if (path.dirname(target) !== this.presenceRoot || path.extname(target) !== '.lock') continue
      const sessionId = path.basename(target, '.lock')
      if (SESSION_ID_PATTERN.test(sessionId)) return sessionId
    }
    return argumentSessionId(args, ['conversation'])
  }

  private readStoredLifecycle(sessionId: string): { notFullyIdle: boolean; killed: boolean } | null {
    try {
      this.summaryDatabase ??= new DatabaseSync(this.summaryDatabasePath, { readOnly: true })
      const row = this.summaryDatabase.prepare(
        'SELECT not_fully_idle AS notFullyIdle, killed FROM conversation_summaries WHERE conversation_id = ? LIMIT 1',
      ).get(sessionId) as { notFullyIdle?: unknown; killed?: unknown } | undefined
      return row ? { notFullyIdle: Boolean(row.notFullyIdle), killed: Boolean(row.killed) } : null
    } catch {
      try {
        this.summaryDatabase?.close()
      } catch {
        // The provider can replace its cache database during an upgrade.
      }
      this.summaryDatabase = null
      return null
    }
  }
}

export class AiSessionInspector {
  private readonly codex: CodexSessionInspector
  private readonly claude: ClaudeSessionInspector
  private readonly antigravity: AntigravitySessionInspector

  constructor(options: {
    codex?: CodexSessionInspector
    claude?: ClaudeSessionInspector
    antigravity?: AntigravitySessionInspector
  } = {}) {
    this.codex = options.codex ?? new CodexSessionInspector()
    this.claude = options.claude ?? new ClaudeSessionInspector()
    this.antigravity = options.antigravity ?? new AntigravitySessionInspector()
  }

  async inspectRuntime(processInfo: ProcessInfo, allowClaudeCwdFallback = true): Promise<AiRuntimeSession | null> {
    if (processInfo.kind === 'codex') {
      const value = await this.codex.inspectRuntime(processInfo)
      const result = value ? {
        summary: value.summary,
        sessionId: value.threadId,
        taskActive: value.taskActive,
      } : null
      if (result) result.summary.workingDirectory ||= processInfo.cwd
      return result
    }
    if (processInfo.kind === 'claude') {
      const result = await this.claude.inspectRuntime(processInfo, allowClaudeCwdFallback)
      if (result) result.summary.workingDirectory ||= processInfo.cwd
      return result
    }
    if (processInfo.kind === 'antigravity') {
      const result = await this.antigravity.inspectRuntime(processInfo)
      if (result) result.summary.workingDirectory ||= processInfo.cwd
      return result
    }
    return null
  }

  async inspectSession(
    provider: 'codex' | 'claude' | 'antigravity',
    sessionId: string,
  ): Promise<AiRuntimeSession | null> {
    if (provider === 'codex') {
      const value = await this.codex.inspectSession(sessionId)
      return value ? {
        summary: value.summary,
        sessionId: value.threadId,
        // A stored rollout describes the last recorded lifecycle, not whether
        // an unobserved process is currently executing that turn.
        taskActive: null,
      } : null
    }
    const value = provider === 'claude'
      ? await this.claude.inspectSession(sessionId)
      : await this.antigravity.inspectSession(sessionId)
    return value ? { ...value, taskActive: null } : null
  }

  async historyPage(
    provider: RemoteHistoryProvider,
    sessionId: string,
    before: number | null,
    limit: number,
  ): Promise<SessionHistoryPage | null> {
    const filePath = provider === 'codex'
      ? await this.codex.historyFile(sessionId)
      : provider === 'claude'
        ? await this.claude.historyFile(sessionId)
        : await this.antigravity.historyFile(sessionId)
    return filePath
      ? readSessionHistoryPage(filePath, provider, before, limit)
      : null
  }
}
