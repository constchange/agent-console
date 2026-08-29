import { promises as fs } from 'node:fs'
import type { Dirent } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { CodexSessionSummary } from '../../shared/types'
import type { SessionHistorySource } from './session-history-reader'

const HEAD_BYTES = 2 * 1024 * 1024
const TAIL_BYTES = 4 * 1024 * 1024
const METADATA_BYTES = 256 * 1024
const MAX_SESSION_FILES = 10_000
const MAX_HISTORY_CHAIN_SEGMENTS = 32
const MAX_SESSION_META_BYTES = 4 * 1024 * 1024
const SESSION_ID_PATTERN = /^[a-f0-9-]{16,64}$/i
const SYNTHETIC_CONTEXT_BLOCK = /<(environment_context|permissions|permissions_instructions|collaboration_mode|apps_instructions|plugins_instructions|skills_instructions|system-reminder)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi
const SYNTHETIC_AGENTS_INSTRUCTIONS = /^# AGENTS\.md instructions for [^\r\n]+(?:\r?\n)+<INSTRUCTIONS>(?:[\s\S]*)/i

interface CachedInspection {
  size: number
  modifiedAt: number
  value: CodexRuntimeSession
}

interface SummaryPart {
  threadId: string | null
  createdAt: string | null
  workingDirectory: string
  firstPrompt: string
  latestPrompt: string
  lastCompletedResponse: string
  lastFinalResponse: string
  taskActive: boolean | null
}

export interface CodexRuntimeSession {
  summary: CodexSessionSummary
  threadId: string | null
  /**
   * Structured Codex lifecycle state. `null` means the session did not expose
   * a lifecycle event that this version of Agent Console understands.
   */
  taskActive: boolean | null
}

export interface CodexSessionInspectorOptions {
  procRoot?: string
  sessionRoots?: string[]
  goalDatabasePath?: string
  stateDatabasePath?: string
}

interface OpenSessionCandidate {
  path: string
  modifiedAt: number
  threadId: string | null
  subagent: boolean
}

interface CodexHistoryBase {
  threadId: string
  endByteOffset: number
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function normalizedText(value: string): string {
  return value
    .replace(SYNTHETIC_CONTEXT_BLOCK, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function rawMessageText(payload: Record<string, unknown>): string {
  if (typeof payload.message === 'string') return payload.message
  if (typeof payload.text === 'string') return payload.text
  if (!Array.isArray(payload.content)) return ''
  return payload.content.map((entry) => {
    const item = objectValue(entry)
    if (!item) return ''
    if (typeof item.input_text === 'string') return item.input_text
    if (typeof item.output_text === 'string') return item.output_text
    if (typeof item.text === 'string') return item.text
    return ''
  }).join(' ')
}

function messageText(payload: Record<string, unknown>): string {
  return normalizedText(rawMessageText(payload))
}

function userMessageText(payload: Record<string, unknown>): string {
  const raw = rawMessageText(payload).trim()
  if (SYNTHETIC_AGENTS_INSTRUCTIONS.test(raw)) return ''
  return normalizedText(raw)
}

function validSessionId(value: unknown): string | null {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value)
    ? value.toLowerCase()
    : null
}

function argumentThreadId(args: string): string | null {
  for (const name of ['session-id', 'thread-id', 'conversation-id']) {
    const match = args.match(new RegExp(`(?:^|\\s)--${name}(?:=|\\s+)([a-f0-9-]{16,64})(?=\\s|$)`, 'i'))
    const sessionId = validSessionId(match?.[1])
    if (sessionId) return sessionId
  }
  // Both `codex resume <id>` and `codex exec resume <id>` retain the exact
  // provider thread identifier in argv. Flags such as `--all` deliberately do
  // not match because they have not selected one conversation yet.
  const resume = args.match(/(?:^|\s)resume(?:\s+--[a-z0-9-]+(?:=[^\s]+)?)*\s+([a-f0-9-]{16,64})(?=\s|$)/i)
  return validSessionId(resume?.[1])
}

function emptyRuntime(threadId: string | null, workingDirectory = ''): CodexRuntimeSession {
  return {
    summary: {
      createdAt: null,
      workingDirectory,
      firstPrompt: '',
      latestPrompt: '',
      lastCompletedResponse: '',
      goal: '',
    },
    threadId,
    taskActive: null,
  }
}

function firstCharacters(value: string, count: number): string {
  return Array.from(value).slice(0, count).join('')
}

function lastCharacters(value: string, count: number): string {
  return Array.from(value).slice(-count).join('')
}

function summarizeLines(value: string): SummaryPart {
  const summary: SummaryPart = {
    threadId: null,
    createdAt: null,
    workingDirectory: '',
    firstPrompt: '',
    latestPrompt: '',
    lastCompletedResponse: '',
    lastFinalResponse: '',
    taskActive: null,
  }

  for (const line of value.split('\n')) {
    if (!line.trim()) continue
    let record: Record<string, unknown> | null = null
    try {
      record = objectValue(JSON.parse(line))
    } catch {
      continue
    }
    if (!record) continue
    const payload = objectValue(record.payload)
    if (!payload) continue

    if (record.type === 'session_meta') {
      if (!summary.threadId) {
        const threadId = typeof payload.id === 'string'
          ? payload.id
          : typeof payload.session_id === 'string' ? payload.session_id : null
        summary.threadId = validSessionId(threadId)
      }
      if (!summary.workingDirectory && typeof payload.cwd === 'string') {
        summary.workingDirectory = payload.cwd
      }
      if (!summary.createdAt) {
        const timestamp = typeof payload.timestamp === 'string'
          ? payload.timestamp
          : typeof record.timestamp === 'string' ? record.timestamp : null
        if (timestamp && Number.isFinite(Date.parse(timestamp))) summary.createdAt = timestamp
      }
      continue
    }

    if (record.type === 'event_msg') {
      if (payload.type === 'task_started') {
        summary.taskActive = true
        continue
      }
      if (payload.type === 'task_complete' || payload.type === 'turn_aborted') {
        summary.taskActive = false
        if (payload.type === 'task_complete') {
          const completed = typeof payload.last_agent_message === 'string'
            ? normalizedText(payload.last_agent_message)
            : ''
          if (completed) summary.lastCompletedResponse = completed
        }
        continue
      }
      if (payload.type === 'user_message') {
        const text = userMessageText(payload)
        if (text) {
          if (!summary.firstPrompt) summary.firstPrompt = text
          summary.latestPrompt = text
        }
        continue
      }
      if (payload.type === 'agent_message') {
        const text = typeof payload.message === 'string'
          ? normalizedText(payload.message)
          : messageText(payload)
        if (text && (payload.phase === 'final_answer' || !summary.lastFinalResponse)) {
          summary.lastFinalResponse = text
        }
        continue
      }
    }

    if (record.type !== 'response_item' || payload.type !== 'message') continue
    const text = payload.role === 'user' ? userMessageText(payload) : messageText(payload)
    if (!text) continue
    if (payload.role === 'user') {
      if (!summary.firstPrompt) summary.firstPrompt = text
      summary.latestPrompt = text
    } else if (payload.role === 'assistant' && payload.phase === 'final_answer') {
      summary.lastFinalResponse = text
    }
  }
  return summary
}

function mergeParts(head: SummaryPart, tail: SummaryPart): CodexRuntimeSession {
  return {
    summary: {
      createdAt: head.createdAt ?? tail.createdAt,
      workingDirectory: head.workingDirectory || tail.workingDirectory,
      firstPrompt: firstCharacters(head.firstPrompt || tail.firstPrompt, 50),
      latestPrompt: firstCharacters(tail.latestPrompt || head.latestPrompt, 50),
      lastCompletedResponse: lastCharacters(
        tail.lastCompletedResponse
          || head.lastCompletedResponse
          || tail.lastFinalResponse
          || head.lastFinalResponse,
        50,
      ),
      goal: '',
    },
    threadId: head.threadId ?? tail.threadId,
    taskActive: tail.taskActive ?? head.taskActive,
  }
}

function isInside(candidate: string, root: string): boolean {
  return candidate.startsWith(`${root}${path.sep}`)
}

export class CodexSessionInspector {
  private readonly procRoot: string
  private readonly sessionRoots: string[]
  private readonly goalDatabasePath: string
  private readonly stateDatabasePath: string
  private readonly cache = new Map<string, CachedInspection>()
  private readonly sessionPathCache = new Map<string, string>()
  private goalDatabase: DatabaseSync | null = null

  constructor(options: CodexSessionInspectorOptions = {}) {
    this.procRoot = path.resolve(options.procRoot ?? '/proc')
    const codexHome = process.env.CODEX_HOME && path.isAbsolute(process.env.CODEX_HOME)
      ? path.resolve(process.env.CODEX_HOME)
      : path.join(os.homedir(), '.codex')
    this.sessionRoots = (options.sessionRoots ?? [
      path.join(codexHome, 'sessions'),
      path.join(codexHome, 'archived_sessions'),
    ]).map((root) => path.resolve(root))
    this.goalDatabasePath = path.resolve(options.goalDatabasePath ?? path.join(codexHome, 'goals_1.sqlite'))
    this.stateDatabasePath = path.resolve(options.stateDatabasePath ?? path.join(codexHome, 'state_5.sqlite'))
  }

  async inspect(pid: number): Promise<CodexSessionSummary | null> {
    const runtime = await this.inspectRuntime(pid)
    return runtime ? { ...runtime.summary } : null
  }

  async inspectRuntime(
    processInfo: number | { pid: number; args?: string; cwd?: string },
  ): Promise<CodexRuntimeSession | null> {
    const pid = typeof processInfo === 'number' ? processInfo : processInfo.pid
    if (!Number.isSafeInteger(pid) || pid <= 0) return null
    const args = typeof processInfo === 'number' ? '' : processInfo.args ?? ''
    const workingDirectory = typeof processInfo === 'number' ? '' : processInfo.cwd ?? ''
    const argumentId = argumentThreadId(args)
    const sessionPath = await this.findOpenSession(pid, argumentId)
      ?? (argumentId ? await this.findSessionById(argumentId) : null)
    if (!sessionPath) return argumentId ? emptyRuntime(argumentId, workingDirectory) : null
    return this.inspectFileWithHistory(sessionPath, argumentId, workingDirectory)
  }

  async inspectSession(threadIdValue: string): Promise<CodexRuntimeSession | null> {
    const threadId = validSessionId(threadIdValue)
    if (!threadId) return null
    const sessionPath = await this.findSessionById(threadId)
    if (!sessionPath) return emptyRuntime(threadId)
    return this.inspectFileWithHistory(sessionPath, threadId)
  }

  /** Resolves only files beneath the provider-owned Codex session roots. */
  async historyFile(threadIdValue: string): Promise<string | null> {
    const threadId = validSessionId(threadIdValue)
    return threadId ? this.findSessionById(threadId) : null
  }

  /**
   * Follows Codex's provider-authored paginated fork ancestry. A child records
   * the exact exclusive byte boundary of its parent, so later parent turns are
   * never presented as part of the child. Malformed/cyclic ancestry is ignored
   * and safely degrades to the requested leaf transcript.
   */
  async historySource(threadIdValue: string): Promise<SessionHistorySource | null> {
    const leafId = validSessionId(threadIdValue)
    if (!leafId) return null
    const leafPath = await this.findSessionById(leafId)
    if (!leafPath) return null
    const leaf: SessionHistorySource = { segments: [{ filePath: leafPath, maxBytes: null }] }
    const segments = [...leaf.segments]
    const visited = new Set([leafId])
    let currentId = leafId
    let currentPath = leafPath

    for (let depth = 1; depth < MAX_HISTORY_CHAIN_SEGMENTS; depth += 1) {
      const historyBase = await this.readHistoryBase(currentPath, currentId)
      if (!historyBase) return { segments }
      if (visited.has(historyBase.threadId)) return leaf
      const parentPath = await this.findSessionById(historyBase.threadId)
      if (!parentPath
        || !await this.sessionFileOwnsThread(parentPath, historyBase.threadId)
        || !await this.validHistoryBoundary(parentPath, historyBase.endByteOffset)) {
        return { segments }
      }
      segments.unshift({ filePath: parentPath, maxBytes: historyBase.endByteOffset })
      visited.add(historyBase.threadId)
      currentId = historyBase.threadId
      currentPath = parentPath
    }

    // An ancestry longer than the hard safety cap cannot be represented by
    // the bounded reader without silently omitting a provider-declared base.
    return await this.readHistoryBase(currentPath, currentId) ? leaf : { segments }
  }

  private async readHistoryBase(filePath: string, expectedThreadId: string): Promise<CodexHistoryBase | null> {
    const payload = await this.readSessionMetadataPayload(filePath)
    if (!payload) return null
    const ownId = validSessionId(payload.id) ?? validSessionId(payload.session_id)
    if (ownId !== expectedThreadId || payload.history_mode !== 'paginated') return null
    const base = objectValue(payload.history_base)
    if (!base) return null
    const threadId = validSessionId(base.thread_id)
    const endByteOffset = base.end_byte_offset
    const endOrdinalExclusive = base.end_ordinal_exclusive
    const forkedFromId = validSessionId(payload.forked_from_id)
    if (!threadId || forkedFromId !== threadId
      || !Number.isSafeInteger(endByteOffset) || Number(endByteOffset) <= 0
      || !Number.isSafeInteger(endOrdinalExclusive) || Number(endOrdinalExclusive) < 0) return null
    return { threadId, endByteOffset: Number(endByteOffset) }
  }

  private async sessionFileOwnsThread(filePath: string, expectedThreadId: string): Promise<boolean> {
    const payload = await this.readSessionMetadataPayload(filePath)
    return Boolean(payload
      && (validSessionId(payload.id) ?? validSessionId(payload.session_id)) === expectedThreadId)
  }

  private async readSessionMetadataPayload(filePath: string): Promise<Record<string, unknown> | null> {
    let handle: fs.FileHandle | null = null
    try {
      handle = await fs.open(filePath, 'r')
      const stats = await handle.stat()
      const limit = Math.min(stats.size, MAX_SESSION_META_BYTES)
      if (limit <= 0) return null
      const pieces: Buffer[] = []
      let total = 0
      let position = 0
      while (position < limit) {
        const buffer = Buffer.alloc(Math.min(64 * 1024, limit - position))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
        if (bytesRead <= 0) break
        const available = buffer.subarray(0, bytesRead)
        const newline = available.indexOf(0x0a)
        const piece = newline < 0 ? available : available.subarray(0, newline)
        pieces.push(piece)
        total += piece.length
        if (newline >= 0) break
        position += bytesRead
      }
      if (total <= 0 || total >= MAX_SESSION_META_BYTES) return null
      const record = objectValue(JSON.parse(Buffer.concat(pieces, total).toString('utf8')))
      const payload = objectValue(record?.payload)
      if (record?.type !== 'session_meta' || !payload) return null
      return payload
    } catch {
      return null
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  private async validHistoryBoundary(filePath: string, endByteOffset: number): Promise<boolean> {
    let handle: fs.FileHandle | null = null
    try {
      handle = await fs.open(filePath, 'r')
      const stats = await handle.stat()
      if (!stats.isFile() || endByteOffset > stats.size) return false
      const byte = Buffer.alloc(1)
      const { bytesRead } = await handle.read(byte, 0, 1, endByteOffset - 1)
      return bytesRead === 1 && byte[0] === 0x0a
    } catch {
      return false
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  private async inspectFile(
    sessionPath: string,
    expectedThreadId: string | null = null,
    workingDirectory = '',
    maximumBytes: number | null = null,
  ): Promise<CodexRuntimeSession | null> {

    try {
      const stats = await fs.stat(sessionPath)
      if (!stats.isFile()) return null
      const sourceBytes = maximumBytes == null ? stats.size : Math.min(stats.size, maximumBytes)
      if (!Number.isSafeInteger(sourceBytes) || sourceBytes < 0) return null
      const cacheKey = maximumBytes == null ? sessionPath : `${sessionPath}\0${sourceBytes}`
      const cached = this.cache.get(cacheKey)
      if (cached && cached.size === sourceBytes && cached.modifiedAt === stats.mtimeMs) {
        const value = structuredClone(cached.value)
        value.threadId ??= expectedThreadId
        value.summary.workingDirectory ||= workingDirectory
        return this.withCurrentGoal(value)
      }

      const handle = await fs.open(sessionPath, 'r')
      try {
        let headSummary: SummaryPart
        if (cached && sourceBytes > cached.size) {
          headSummary = {
            threadId: cached.value.threadId,
            createdAt: cached.value.summary.createdAt,
            workingDirectory: cached.value.summary.workingDirectory ?? '',
            firstPrompt: cached.value.summary.firstPrompt,
            latestPrompt: cached.value.summary.latestPrompt,
            lastCompletedResponse: cached.value.summary.lastCompletedResponse,
            lastFinalResponse: '',
            taskActive: cached.value.taskActive,
          }
        } else {
          const headLength = Math.min(HEAD_BYTES, sourceBytes)
          const headBuffer = Buffer.alloc(headLength)
          await handle.read(headBuffer, 0, headLength, 0)
          let headText = headBuffer.toString('utf8')
          if (sourceBytes > headLength) headText = headText.slice(0, headText.lastIndexOf('\n') + 1)
          headSummary = summarizeLines(headText)
        }

        let tailText = ''
        if (sourceBytes > HEAD_BYTES || cached) {
          const tailStart = Math.max(0, sourceBytes - TAIL_BYTES)
          const readStart = Math.max(0, tailStart - 1)
          const tailLength = sourceBytes - readStart
          const tailBuffer = Buffer.alloc(tailLength)
          await handle.read(tailBuffer, 0, tailLength, readStart)
          tailText = tailBuffer.toString('utf8')
          if (readStart > 0) {
            const firstBreak = tailText.indexOf('\n')
            tailText = firstBreak >= 0 ? tailText.slice(firstBreak + 1) : ''
          }
        }

        const value = mergeParts(headSummary, summarizeLines(tailText))
        value.threadId ??= expectedThreadId
        value.summary.workingDirectory ||= workingDirectory
        this.cache.set(cacheKey, { size: sourceBytes, modifiedAt: stats.mtimeMs, value })
        while (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!)
        return this.withCurrentGoal(value)
      } finally {
        await handle.close()
      }
    } catch {
      return null
    }
  }

  private async inspectFileWithHistory(
    sessionPath: string,
    expectedThreadId: string | null,
    workingDirectory = '',
  ): Promise<CodexRuntimeSession | null> {
    const leaf = await this.inspectFile(sessionPath, expectedThreadId, workingDirectory)
    const threadId = leaf?.threadId ?? expectedThreadId
    if (!leaf || !threadId) return leaf
    const source = await this.historySource(threadId)
    if (!source || source.segments.length <= 1) return leaf

    const inspected = new Map<number, CodexRuntimeSession | null>()
    const inspectSegment = async (index: number): Promise<CodexRuntimeSession | null> => {
      if (inspected.has(index)) return inspected.get(index) ?? null
      const segment = source.segments[index]
      const value = segment.filePath === sessionPath && segment.maxBytes == null
        ? leaf
        : await this.inspectFile(segment.filePath, null, '', segment.maxBytes)
      inspected.set(index, value)
      return value
    }

    let firstPrompt = ''
    for (let index = 0; index < source.segments.length; index += 1) {
      firstPrompt = (await inspectSegment(index))?.summary.firstPrompt ?? ''
      if (firstPrompt) break
    }

    let latestPrompt = ''
    let lastCompletedResponse = ''
    for (let index = source.segments.length - 1; index >= 0; index -= 1) {
      const summary = (await inspectSegment(index))?.summary
      latestPrompt ||= summary?.latestPrompt ?? ''
      lastCompletedResponse ||= summary?.lastCompletedResponse ?? ''
      if (latestPrompt && lastCompletedResponse) break
    }

    return {
      ...leaf,
      summary: {
        ...leaf.summary,
        firstPrompt: firstPrompt || leaf.summary.firstPrompt,
        latestPrompt: latestPrompt || leaf.summary.latestPrompt,
        lastCompletedResponse: lastCompletedResponse || leaf.summary.lastCompletedResponse,
      },
    }
  }

  private withCurrentGoal(value: CodexRuntimeSession): CodexRuntimeSession {
    return {
      summary: { ...value.summary, goal: this.readGoal(value.threadId) },
      threadId: value.threadId,
      taskActive: value.taskActive,
    }
  }

  private readGoal(threadId: string | null): string {
    if (!threadId) return ''
    try {
      this.goalDatabase ??= new DatabaseSync(this.goalDatabasePath, { readOnly: true })
      const row = this.goalDatabase.prepare(
        'SELECT objective FROM thread_goals WHERE thread_id = ? LIMIT 1',
      ).get(threadId) as { objective?: unknown } | undefined
      return typeof row?.objective === 'string'
        ? normalizedText(row.objective).slice(0, 4_000)
        : ''
    } catch {
      try {
        this.goalDatabase?.close()
      } catch {
        // The read-only Codex goal database may disappear during an upgrade.
      }
      this.goalDatabase = null
      return ''
    }
  }

  private async findOpenSession(pid: number, preferredThreadId: string | null): Promise<string | null> {
    const descriptorDirectory = path.join(this.procRoot, String(pid), 'fd')
    let descriptors: string[]
    try {
      descriptors = await fs.readdir(descriptorDirectory)
    } catch {
      return null
    }

    const candidates: OpenSessionCandidate[] = []
    await Promise.all(descriptors.map(async (descriptor) => {
      try {
        const descriptorPath = path.join(descriptorDirectory, descriptor)
        const target = await fs.readlink(descriptorPath)
        if (target.endsWith(' (deleted)')) return
        const candidate = path.resolve(path.isAbsolute(target) ? target : path.join(descriptorDirectory, target))
        if (path.extname(candidate) !== '.jsonl' || !this.sessionRoots.some((root) => isInside(candidate, root))) return
        const stats = await fs.stat(candidate)
        if (!stats.isFile()) return
        const metadata = await this.sessionMetadata(candidate)
        candidates.push({
          path: candidate,
          modifiedAt: stats.mtimeMs,
          threadId: metadata.threadId,
          subagent: metadata.subagent,
        })
      } catch {
        // File descriptors may close while a process scan is running.
      }
    }))
    return candidates.sort((left, right) => {
      const leftExact = preferredThreadId && left.threadId === preferredThreadId ? 1 : 0
      const rightExact = preferredThreadId && right.threadId === preferredThreadId ? 1 : 0
      return rightExact - leftExact
        || Number(left.subagent) - Number(right.subagent)
        || right.modifiedAt - left.modifiedAt
    })[0]?.path ?? null
  }

  private async sessionMetadata(filePath: string): Promise<{ threadId: string | null; subagent: boolean }> {
    let handle: fs.FileHandle | null = null
    try {
      handle = await fs.open(filePath, 'r')
      const stats = await handle.stat()
      const buffer = Buffer.alloc(Math.min(METADATA_BYTES, stats.size))
      await handle.read(buffer, 0, buffer.length, 0)
      for (const line of buffer.toString('utf8').split('\n')) {
        if (!line.trim()) continue
        const record = objectValue(JSON.parse(line))
        const payload = objectValue(record?.payload)
        if (record?.type !== 'session_meta' || !payload) continue
        return {
          threadId: validSessionId(payload.id) ?? validSessionId(payload.session_id),
          subagent: payload.thread_source === 'subagent'
            || typeof payload.agent_path === 'string'
            || Boolean(objectValue(payload.source)?.subagent),
        }
      }
    } catch {
      // A rollout may rotate between descriptor enumeration and metadata read.
    } finally {
      await handle?.close().catch(() => undefined)
    }
    return { threadId: null, subagent: false }
  }

  private async findSessionById(threadId: string): Promise<string | null> {
    const cached = this.sessionPathCache.get(threadId)
    if (cached && await this.isApprovedSessionFile(cached)) return cached
    this.sessionPathCache.delete(threadId)

    let database: DatabaseSync | null = null
    try {
      database = new DatabaseSync(this.stateDatabasePath, { readOnly: true })
      const row = database.prepare(
        'SELECT rollout_path AS rolloutPath FROM threads WHERE id = ? LIMIT 1',
      ).get(threadId) as { rolloutPath?: unknown } | undefined
      if (typeof row?.rolloutPath === 'string') {
        const candidate = path.resolve(row.rolloutPath)
        if (await this.isApprovedSessionFile(candidate)) {
          this.sessionPathCache.set(threadId, candidate)
          return candidate
        }
      }
    } catch {
      // Older Codex versions may not expose the compact thread index.
    } finally {
      try {
        database?.close()
      } catch {
        // Codex may replace its state database during an upgrade.
      }
    }

    const directories = [...this.sessionRoots]
    let inspected = 0
    while (directories.length > 0 && inspected < MAX_SESSION_FILES) {
      const directory = directories.pop()!
      let entries: Dirent[]
      try {
        entries = await fs.readdir(directory, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        const candidate = path.join(directory, entry.name)
        if (entry.isDirectory()) {
          directories.push(candidate)
          continue
        }
        if (!entry.isFile()) continue
        inspected += 1
        if (entry.name === `${threadId}.jsonl` || entry.name.endsWith(`-${threadId}.jsonl`)) {
          this.sessionPathCache.set(threadId, candidate)
          return candidate
        }
        if (inspected >= MAX_SESSION_FILES) break
      }
    }
    return null
  }

  private async isApprovedSessionFile(candidate: string): Promise<boolean> {
    if (path.extname(candidate) !== '.jsonl'
      || !this.sessionRoots.some((root) => isInside(candidate, root))) return false
    try {
      return (await fs.stat(candidate)).isFile()
    } catch {
      return false
    }
  }
}
