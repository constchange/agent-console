import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type {
  RemoteHistoryDirection,
  RemoteHistoryEntry,
  RemoteHistoryFilter,
  RemoteHistoryProvider,
} from '../../shared/remote-protocol'

const MAX_SCAN_BYTES = 512 * 1024
const MAX_ENTRY_CHARACTERS = 4_000
const MAX_PAGE_ENTRIES = 20
const MAX_DOCUMENT_RECORD_BYTES = 4 * 1024 * 1024
const MAX_LATEST_DOCUMENT_SCAN_PAGES = 32
const SYNTHETIC_CONTEXT_BLOCK = /<(environment_context|permissions|permissions_instructions|collaboration_mode|apps_instructions|plugins_instructions|skills_instructions|system-reminder)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi
const SYNTHETIC_AGENTS_INSTRUCTIONS = /^# AGENTS\.md instructions for [^\r\n]+(?:\r?\n)+<INSTRUCTIONS>(?:[\s\S]*)/i

interface HistoryCandidate extends RemoteHistoryEntry {
  offset: number
  endOffset: number
  schema: 'primary' | 'fallback'
  searchText: string
}

export interface SessionHistoryPage {
  sourceBytes: number
  scannedBytes: number
  entries: RemoteHistoryEntry[]
  direction: RemoteHistoryDirection
  filter: RemoteHistoryFilter
  query: string | null
  nextCursor: number | null
  nextBefore: number | null
  hasMore: boolean
}

/**
 * A provider-owned transcript can be a virtual sequence of immutable prefixes
 * followed by one live file. `maxBytes` is an exclusive byte boundary recorded
 * by the provider at fork time; it prevents later writes to an ancestor from
 * leaking into the child conversation.
 */
export interface SessionHistorySegment {
  filePath: string
  maxBytes: number | null
}

export interface SessionHistorySource {
  segments: SessionHistorySegment[]
}

interface ResolvedHistorySegment extends SessionHistorySegment {
  baseOffset: number
  sourceBytes: number
}

export interface SessionMessageDocument {
  messageId: `history-${number}`
  role: RemoteHistoryEntry['role']
  timestamp: string | null
  fingerprint: string
  content: string
}

export class SessionMessageDocumentTooLargeError extends Error {
  constructor() {
    super('The provider message exceeds the safe document-viewer limit.')
    this.name = 'SessionMessageDocumentTooLargeError'
  }
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function timestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null
  return new Date(value).toISOString()
}

function rawContentText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value.map((entry) => {
    const item = objectValue(entry)
    if (!item || item.type === 'tool_result' || item.type === 'tool_use') return ''
    if (typeof item.text === 'string') return item.text
    if (typeof item.input_text === 'string') return item.input_text
    if (typeof item.output_text === 'string') return item.output_text
    return ''
  }).filter(Boolean).join('\n')
}

function cleanHistoryText(value: unknown): { text: string; searchText: string; truncated: boolean } | null {
  const raw = (typeof value === 'string' ? value : rawContentText(value))
    .replace(SYNTHETIC_CONTEXT_BLOCK, ' ')
    .replace(/\r/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
  if (!raw) return null
  const characters = Array.from(raw)
  return {
    text: characters.slice(0, MAX_ENTRY_CHARACTERS).join(''),
    searchText: raw,
    truncated: characters.length > MAX_ENTRY_CHARACTERS,
  }
}

function queryIndex(text: string, query: string): number {
  return text.toLowerCase().indexOf(query.toLowerCase())
}

/** Keeps a distant match visible without returning an unbounded message. */
function searchExcerpt(text: string, query: string): string {
  const matchIndex = queryIndex(text, query)
  const characters = Array.from(text)
  if (characters.length <= MAX_ENTRY_CHARACTERS || matchIndex < 0) {
    return characters.slice(0, MAX_ENTRY_CHARACTERS).join('')
  }
  const matchCharacterIndex = Array.from(text.slice(0, matchIndex)).length
  const queryCharacters = Math.max(1, Array.from(query).length)
  let start = Math.max(0, matchCharacterIndex - Math.floor((MAX_ENTRY_CHARACTERS - queryCharacters) / 2))
  let end = Math.min(characters.length, start + MAX_ENTRY_CHARACTERS)
  start = Math.max(0, end - MAX_ENTRY_CHARACTERS)
  return characters.slice(start, end).join('')
}

function candidate(
  offset: number,
  endOffset: number,
  role: RemoteHistoryEntry['role'],
  value: unknown,
  timestampValue: unknown,
  schema: HistoryCandidate['schema'] = 'primary',
): HistoryCandidate | null {
  const content = cleanHistoryText(value)
  if (!content) return null
  return {
    id: `history-${offset}`,
    role,
    text: content.text,
    timestamp: timestamp(timestampValue),
    truncated: content.truncated,
    offset,
    endOffset,
    schema,
    searchText: content.searchText,
  }
}

function codexCandidate(record: Record<string, unknown>, offset: number, endOffset: number): HistoryCandidate | null {
  const payload = objectValue(record.payload)
  if (!payload) return null
  if (record.type === 'event_msg' && payload.type === 'user_message') {
    const content = payload.message ?? payload.content
    const raw = typeof content === 'string' ? content : rawContentText(content)
    return SYNTHETIC_AGENTS_INSTRUCTIONS.test(raw.trim())
      ? null
      : candidate(offset, endOffset, 'user', content, record.timestamp)
  }
  if (record.type === 'event_msg' && payload.type === 'agent_message') {
    return candidate(offset, endOffset, 'assistant', payload.message ?? payload.content, record.timestamp)
  }
  if (record.type !== 'response_item' || payload.type !== 'message') return null
  if (payload.role !== 'user' && payload.role !== 'assistant') return null
  if (payload.role === 'user'
    && SYNTHETIC_AGENTS_INSTRUCTIONS.test(rawContentText(payload.content).trim())) return null
  return candidate(offset, endOffset, payload.role, payload.content, record.timestamp, 'fallback')
}

function claudeCandidate(record: Record<string, unknown>, offset: number, endOffset: number): HistoryCandidate | null {
  const message = objectValue(record.message)
  if (!message || record.isMeta === true) return null
  if (record.type === 'user' && message.role === 'user') {
    return candidate(offset, endOffset, 'user', message.content, record.timestamp)
  }
  if (record.type === 'assistant' && message.role === 'assistant') {
    return candidate(offset, endOffset, 'assistant', message.content, record.timestamp)
  }
  return null
}

function antigravityCandidate(record: Record<string, unknown>, offset: number, endOffset: number): HistoryCandidate | null {
  if (record.type === 'USER_INPUT' && record.source === 'USER_EXPLICIT') {
    return candidate(offset, endOffset, 'user', record.content, record.created_at ?? record.timestamp)
  }
  if (record.source !== 'MODEL' || record.type !== 'PLANNER_RESPONSE') return null
  if (Array.isArray(record.tool_calls) && record.tool_calls.length > 0) return null
  return candidate(
    offset,
    endOffset,
    'assistant',
    typeof record.content === 'string' ? record.content : record.thinking,
    record.created_at ?? record.timestamp,
  )
}

function parseCandidate(
  provider: RemoteHistoryProvider,
  line: string,
  offset: number,
  endOffset: number,
): HistoryCandidate | null {
  try {
    const record = objectValue(JSON.parse(line))
    if (!record) return null
    if (provider === 'codex') return codexCandidate(record, offset, endOffset)
    if (provider === 'claude') return claudeCandidate(record, offset, endOffset)
    return antigravityCandidate(record, offset, endOffset)
  } catch {
    return null
  }
}

function boundedLimit(value: number): number {
  if (!Number.isSafeInteger(value)) return 12
  return Math.min(MAX_PAGE_ENTRIES, Math.max(1, value))
}

function filteredCandidates(
  provider: RemoteHistoryProvider,
  candidates: HistoryCandidate[],
  filter: RemoteHistoryFilter,
  query: string | null,
): HistoryCandidate[] {
  const preferred = provider === 'codex' && candidates.some((entry) => entry.schema === 'primary')
    ? candidates.filter((entry) => entry.schema === 'primary')
    : candidates
  const roleFiltered = filter === 'user' ? preferred.filter((entry) => entry.role === 'user') : preferred
  return query
    ? roleFiltered.filter((entry) => queryIndex(entry.searchText, query) >= 0)
    : roleFiltered
}

function publicEntries(candidates: HistoryCandidate[], query: string | null): RemoteHistoryEntry[] {
  return candidates.map(({ offset: _offset, endOffset: _endOffset, schema: _schema, searchText, ...entry }) => ({
    ...entry,
    text: query ? searchExcerpt(searchText, query) : entry.text,
  }))
}

async function byteBefore(handle: fs.FileHandle, offset: number): Promise<number | null> {
  if (offset <= 0) return null
  const probe = Buffer.alloc(1)
  const { bytesRead } = await handle.read(probe, 0, 1, offset - 1)
  return bytesRead === 1 ? probe[0] : null
}

async function readCandidateAt(
  handle: fs.FileHandle,
  sourceBytes: number,
  provider: RemoteHistoryProvider,
  offset: number,
): Promise<HistoryCandidate | null> {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= sourceBytes) return null
  if (offset > 0 && await byteBefore(handle, offset) !== 0x0a) return null

  const pieces: Buffer[] = []
  let position = offset
  let total = 0
  let endOffset = offset
  while (position < sourceBytes) {
    const requested = Math.min(64 * 1024, sourceBytes - position)
    const buffer = Buffer.alloc(requested)
    const { bytesRead } = await handle.read(buffer, 0, requested, position)
    if (bytesRead <= 0) break
    const available = buffer.subarray(0, bytesRead)
    const newline = available.indexOf(0x0a)
    const piece = newline < 0 ? available : available.subarray(0, newline)
    total += piece.length
    if (total > MAX_DOCUMENT_RECORD_BYTES) throw new SessionMessageDocumentTooLargeError()
    if (piece.length > 0) pieces.push(piece)
    if (newline >= 0) {
      endOffset = position + newline + 1
      break
    }
    position += bytesRead
    endOffset = position
  }
  if (pieces.length === 0) return null
  return parseCandidate(provider, Buffer.concat(pieces, total).toString('utf8'), offset, endOffset)
}

function parseChunk(
  provider: RemoteHistoryProvider,
  chunk: Buffer,
  baseOffset: number,
  firstComplete: number,
  completeEnd: number,
): HistoryCandidate[] {
  const candidates: HistoryCandidate[] = []
  let lineStart = firstComplete
  for (let index = firstComplete; index < completeEnd; index += 1) {
    if (chunk[index] !== 0x0a) continue
    if (index > lineStart) {
      const parsed = parseCandidate(
        provider,
        chunk.subarray(lineStart, index).toString('utf8'),
        baseOffset + lineStart,
        baseOffset + index + 1,
      )
      if (parsed) candidates.push(parsed)
    }
    lineStart = index + 1
  }
  if (lineStart < completeEnd) {
    const parsed = parseCandidate(
      provider,
      chunk.subarray(lineStart, completeEnd).toString('utf8'),
      baseOffset + lineStart,
      baseOffset + completeEnd,
    )
    if (parsed) candidates.push(parsed)
  }
  return candidates
}

async function readBackwardPage(
  handle: fs.FileHandle,
  sourceBytes: number,
  provider: RemoteHistoryProvider,
  cursorValue: number | null,
  limit: number,
  filter: RemoteHistoryFilter,
  query: string | null,
): Promise<SessionHistoryPage> {
  const before = cursorValue == null
    ? sourceBytes
    : Math.min(sourceBytes, Math.max(0, Math.trunc(cursorValue)))
  if (before === 0) {
    return {
      sourceBytes, scannedBytes: 0, entries: [], direction: 'backward', filter, query,
      nextCursor: null, nextBefore: null, hasMore: false,
    }
  }

  const start = Math.max(0, before - MAX_SCAN_BYTES)
  const buffer = Buffer.alloc(before - start)
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
  if (bytesRead !== buffer.length) throw new Error('Provider transcript changed while a history page was read.')
  const chunk = buffer.subarray(0, bytesRead)
  let firstComplete = 0
  if (start > 0 && await byteBefore(handle, start) !== 0x0a) {
    const firstBreak = chunk.indexOf(0x0a)
    firstComplete = firstBreak < 0 ? chunk.length : firstBreak + 1
  }
  let completeEnd = chunk.length
  if (before < sourceBytes && await byteBefore(handle, before) !== 0x0a) {
    const lastBreak = chunk.lastIndexOf(0x0a)
    completeEnd = lastBreak < firstComplete ? firstComplete : lastBreak + 1
  }

  const preferred = filteredCandidates(
    provider,
    parseChunk(provider, chunk, start, firstComplete, completeEnd),
    filter,
    query,
  )
  const selected = preferred.slice(-limit)
  const earliestOffset = selected[0]?.offset
  let nextCursor = earliestOffset != null && (start > 0 || preferred.length > selected.length)
    ? earliestOffset
    : start > 0 ? start : null
  if (nextCursor != null && (nextCursor <= 0 || nextCursor >= before)) nextCursor = null
  return {
    sourceBytes,
    scannedBytes: bytesRead,
    entries: publicEntries(selected, query),
    direction: 'backward',
    filter,
    query,
    nextCursor,
    nextBefore: nextCursor,
    hasMore: nextCursor != null,
  }
}

async function readForwardPage(
  handle: fs.FileHandle,
  sourceBytes: number,
  provider: RemoteHistoryProvider,
  cursorValue: number | null,
  limit: number,
  filter: RemoteHistoryFilter,
  query: string | null,
): Promise<SessionHistoryPage> {
  const cursor = cursorValue == null
    ? 0
    : Math.min(sourceBytes, Math.max(0, Math.trunc(cursorValue)))
  if (cursor >= sourceBytes) {
    return {
      sourceBytes, scannedBytes: 0, entries: [], direction: 'forward', filter, query,
      nextCursor: null, nextBefore: null, hasMore: false,
    }
  }

  const end = Math.min(sourceBytes, cursor + MAX_SCAN_BYTES)
  const buffer = Buffer.alloc(end - cursor)
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, cursor)
  if (bytesRead !== buffer.length) throw new Error('Provider transcript changed while a history page was read.')
  const chunk = buffer.subarray(0, bytesRead)
  let firstComplete = 0
  if (cursor > 0 && await byteBefore(handle, cursor) !== 0x0a) {
    const firstBreak = chunk.indexOf(0x0a)
    firstComplete = firstBreak < 0 ? chunk.length : firstBreak + 1
  }
  let completeEnd = chunk.length
  if (end < sourceBytes) {
    const lastBreak = chunk.lastIndexOf(0x0a)
    completeEnd = lastBreak < firstComplete ? firstComplete : lastBreak + 1
  }

  const preferred = filteredCandidates(
    provider,
    parseChunk(provider, chunk, cursor, firstComplete, completeEnd),
    filter,
    query,
  )
  const selected = preferred.slice(0, limit)
  let nextCursor: number | null = null
  if (selected.length === limit) {
    nextCursor = selected[selected.length - 1].endOffset
  } else if (end < sourceBytes) {
    if (completeEnd > firstComplete) nextCursor = cursor + completeEnd
    else if (firstComplete > 0 && firstComplete < chunk.length) nextCursor = cursor + firstComplete
    else nextCursor = end
  }
  if (nextCursor != null && (nextCursor <= cursor || nextCursor >= sourceBytes)) nextCursor = null
  return {
    sourceBytes,
    scannedBytes: bytesRead,
    entries: publicEntries(selected, query),
    direction: 'forward',
    filter,
    query,
    nextCursor,
    nextBefore: null,
    hasMore: nextCursor != null,
  }
}

async function latestAssistantMessageId(
  handle: fs.FileHandle,
  sourceBytes: number,
  provider: RemoteHistoryProvider,
): Promise<`history-${number}` | null> {
  let cursor: number | null = null
  for (let pageNumber = 0; pageNumber < MAX_LATEST_DOCUMENT_SCAN_PAGES; pageNumber += 1) {
    const page = await readBackwardPage(handle, sourceBytes, provider, cursor, MAX_PAGE_ENTRIES, 'all', null)
    const latest = [...page.entries].reverse().find((entry) => entry.role === 'assistant')
    if (latest && /^history-\d{1,16}$/.test(latest.id)) return latest.id as `history-${number}`
    if (!page.hasMore || page.nextCursor == null) return null
    cursor = page.nextCursor
  }
  return null
}

/**
 * Resolves one displayed history entry, or the latest assistant entry, and
 * returns its complete cleaned text. Reads remain bound to the Core-resolved
 * transcript and a single JSONL record; paths never cross the remote boundary.
 */
async function readSessionMessageDocumentFromFile(
  filePath: string,
  provider: RemoteHistoryProvider,
  selector: 'latest' | `history-${number}`,
  maximumBytes: number | null = null,
): Promise<SessionMessageDocument | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let handle: fs.FileHandle | null = null
    try {
      handle = await fs.open(filePath, 'r')
      const stats = await handle.stat()
      if (!stats.isFile() || !Number.isSafeInteger(stats.size) || stats.size <= 0) return null
      const sourceBytes = maximumBytes == null ? stats.size : Math.min(stats.size, maximumBytes)
      if (sourceBytes <= 0) return null
      const messageId = selector === 'latest'
        ? await latestAssistantMessageId(handle, sourceBytes, provider)
        : selector
      if (!messageId) return null
      const match = /^history-(\d{1,16})$/.exec(messageId)
      if (!match) return null
      const entry = await readCandidateAt(handle, sourceBytes, provider, Number(match[1]))
      if (!entry || entry.id !== messageId || selector === 'latest' && entry.role !== 'assistant') return null
      const content = entry.searchText
      return {
        messageId,
        role: entry.role,
        timestamp: entry.timestamp,
        fingerprint: createHash('sha256')
          .update(provider)
          .update('\0')
          .update(messageId)
          .update('\0')
          .update(content)
          .digest('hex'),
        content,
      }
    } catch (error) {
      if (error instanceof SessionMessageDocumentTooLargeError) throw error
      if (attempt === 2) return null
      await new Promise((resolve) => setTimeout(resolve, 80 * (attempt + 1)))
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }
  return null
}

/**
 * Reads at most 512 KiB from one Core-resolved transcript. Cursors always move
 * in the requested direction, even across a single gigantic JSONL record, so
 * a tool-output line can be skipped without allocating or parsing it whole.
 * The two optional arguments preserve the original backward-only call shape.
 */
async function readSessionHistoryFilePage(
  filePath: string,
  provider: RemoteHistoryProvider,
  cursorValue: number | null,
  limitValue: number,
  direction: RemoteHistoryDirection = 'backward',
  filter: RemoteHistoryFilter = 'all',
  queryValue: string | null = null,
  maximumBytes: number | null = null,
): Promise<SessionHistoryPage | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let handle: fs.FileHandle | null = null
    try {
      handle = await fs.open(filePath, 'r')
      const stats = await handle.stat()
      if (!stats.isFile() || !Number.isSafeInteger(stats.size)) return null
      const sourceBytes = maximumBytes == null ? stats.size : Math.min(stats.size, maximumBytes)
      const limit = boundedLimit(limitValue)
      const query = queryValue?.trim() || null
      return direction === 'forward'
        ? await readForwardPage(handle, sourceBytes, provider, cursorValue, limit, filter, query)
        : await readBackwardPage(handle, sourceBytes, provider, cursorValue, limit, filter, query)
    } catch {
      if (attempt === 2) return null
      await new Promise((resolve) => setTimeout(resolve, 80 * (attempt + 1)))
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }
  return null
}

async function resolveHistorySegments(source: SessionHistorySource): Promise<ResolvedHistorySegment[] | null> {
  if (!Array.isArray(source.segments) || source.segments.length === 0 || source.segments.length > 32) return null
  const resolved: ResolvedHistorySegment[] = []
  let baseOffset = 0
  for (const segment of source.segments) {
    if (typeof segment.filePath !== 'string' || !segment.filePath) return null
    if (segment.maxBytes !== null
      && (!Number.isSafeInteger(segment.maxBytes) || segment.maxBytes < 0)) return null
    try {
      const stats = await fs.stat(segment.filePath)
      if (!stats.isFile() || !Number.isSafeInteger(stats.size)) return null
      const sourceBytes = segment.maxBytes == null ? stats.size : Math.min(stats.size, segment.maxBytes)
      if (!Number.isSafeInteger(baseOffset + sourceBytes)) return null
      resolved.push({ ...segment, baseOffset, sourceBytes })
      baseOffset += sourceBytes
    } catch {
      return null
    }
  }
  return resolved
}

function virtualHistoryId(id: string, baseOffset: number): `history-${number}` | null {
  const match = /^history-(\d{1,16})$/.exec(id)
  if (!match) return null
  const offset = Number(match[1]) + baseOffset
  return Number.isSafeInteger(offset) ? `history-${offset}` : null
}

function virtualEntries(entries: RemoteHistoryEntry[], baseOffset: number): RemoteHistoryEntry[] {
  return entries.flatMap((entry) => {
    const id = virtualHistoryId(entry.id, baseOffset)
    return id ? [{ ...entry, id }] : []
  })
}

/**
 * Reads a virtual provider history without concatenating it. Exactly one
 * segment, and therefore at most 512 KiB, is scanned per page request.
 */
export async function readSessionHistorySourcePage(
  source: SessionHistorySource,
  provider: RemoteHistoryProvider,
  cursorValue: number | null,
  limitValue: number,
  direction: RemoteHistoryDirection = 'backward',
  filter: RemoteHistoryFilter = 'all',
  queryValue: string | null = null,
): Promise<SessionHistoryPage | null> {
  const segments = await resolveHistorySegments(source)
  if (!segments) return null
  const sourceBytes = segments.reduce((total, segment) => total + segment.sourceBytes, 0)
  const cursor = cursorValue == null
    ? direction === 'backward' ? sourceBytes : 0
    : Math.min(sourceBytes, Math.max(0, Math.trunc(cursorValue)))

  let segmentIndex = -1
  if (direction === 'backward') {
    for (let index = segments.length - 1; index >= 0; index -= 1) {
      const segment = segments[index]
      if (segment.sourceBytes > 0 && segment.baseOffset < cursor) {
        segmentIndex = index
        break
      }
    }
  } else {
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]
      const endOffset = segment.baseOffset + segment.sourceBytes
      if (segment.sourceBytes > 0 && cursor < endOffset) {
        segmentIndex = index
        break
      }
    }
  }

  const query = queryValue?.trim() || null
  if (segmentIndex < 0) {
    return {
      sourceBytes, scannedBytes: 0, entries: [], direction, filter, query,
      nextCursor: null, nextBefore: null, hasMore: false,
    }
  }

  const segment = segments[segmentIndex]
  const localCursor = direction === 'backward'
    ? Math.min(segment.sourceBytes, cursor - segment.baseOffset)
    : Math.max(0, cursor - segment.baseOffset)
  const page = await readSessionHistoryFilePage(
    segment.filePath,
    provider,
    localCursor,
    limitValue,
    direction,
    filter,
    query,
    segment.sourceBytes,
  )
  if (!page) return null

  const hasAdjacent = direction === 'backward'
    ? segments.slice(0, segmentIndex).some((item) => item.sourceBytes > 0)
    : segments.slice(segmentIndex + 1).some((item) => item.sourceBytes > 0)
  const localNext = page.nextCursor
  const nextCursor = localNext != null
    ? segment.baseOffset + localNext
    : hasAdjacent
      ? direction === 'backward'
        ? segment.baseOffset
        : segment.baseOffset + segment.sourceBytes
      : null
  return {
    ...page,
    sourceBytes,
    entries: virtualEntries(page.entries, segment.baseOffset),
    nextCursor,
    nextBefore: direction === 'backward' ? nextCursor : null,
    hasMore: nextCursor != null,
  }
}

/** Resolves a complete message by its virtual offset across a fork chain. */
export async function readSessionMessageDocumentFromSource(
  source: SessionHistorySource,
  provider: RemoteHistoryProvider,
  selector: 'latest' | `history-${number}`,
): Promise<SessionMessageDocument | null> {
  const segments = await resolveHistorySegments(source)
  if (!segments) return null

  let selectedSegment: ResolvedHistorySegment | null = null
  let localSelector: 'latest' | `history-${number}` = selector
  if (selector === 'latest') {
    for (let index = segments.length - 1; index >= 0; index -= 1) {
      const segment = segments[index]
      if (segment.sourceBytes <= 0) continue
      const candidate = await readSessionMessageDocumentFromFile(
        segment.filePath,
        provider,
        'latest',
        segment.sourceBytes,
      )
      if (!candidate) continue
      const messageId = virtualHistoryId(candidate.messageId, segment.baseOffset)
      if (!messageId) return null
      const fingerprint = createHash('sha256')
        .update(provider).update('\0').update(messageId).update('\0').update(candidate.content).digest('hex')
      return { ...candidate, messageId, fingerprint }
    }
    return null
  }

  const match = /^history-(\d{1,16})$/.exec(selector)
  if (!match) return null
  const virtualOffset = Number(match[1])
  if (!Number.isSafeInteger(virtualOffset)) return null
  for (const segment of segments) {
    const endOffset = segment.baseOffset + segment.sourceBytes
    if (virtualOffset >= segment.baseOffset && virtualOffset < endOffset) {
      selectedSegment = segment
      localSelector = `history-${virtualOffset - segment.baseOffset}`
      break
    }
  }
  if (!selectedSegment) return null
  const document = await readSessionMessageDocumentFromFile(
    selectedSegment.filePath,
    provider,
    localSelector,
    selectedSegment.sourceBytes,
  )
  if (!document) return null
  const messageId = virtualHistoryId(document.messageId, selectedSegment.baseOffset)
  if (!messageId || messageId !== selector) return null
  const fingerprint = createHash('sha256')
    .update(provider).update('\0').update(messageId).update('\0').update(document.content).digest('hex')
  return { ...document, messageId, fingerprint }
}

export function readSessionHistoryPage(
  filePath: string,
  provider: RemoteHistoryProvider,
  cursorValue: number | null,
  limitValue: number,
  direction: RemoteHistoryDirection = 'backward',
  filter: RemoteHistoryFilter = 'all',
  queryValue: string | null = null,
): Promise<SessionHistoryPage | null> {
  return readSessionHistorySourcePage(
    { segments: [{ filePath, maxBytes: null }] },
    provider,
    cursorValue,
    limitValue,
    direction,
    filter,
    queryValue,
  )
}

export function readSessionMessageDocument(
  filePath: string,
  provider: RemoteHistoryProvider,
  selector: 'latest' | `history-${number}`,
): Promise<SessionMessageDocument | null> {
  return readSessionMessageDocumentFromSource(
    { segments: [{ filePath, maxBytes: null }] },
    provider,
    selector,
  )
}
