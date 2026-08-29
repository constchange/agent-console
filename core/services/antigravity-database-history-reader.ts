import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type {
  RemoteHistoryDirection,
  RemoteHistoryEntry,
  RemoteHistoryFilter,
} from '../../shared/remote-protocol'
import {
  SessionMessageDocumentTooLargeError,
  type SessionHistoryPage,
  type SessionMessageDocument,
} from './session-history-reader'

const MAX_SCAN_BYTES = 512 * 1024
const MAX_PAGE_ENTRIES = 20
const MAX_ENTRY_CHARACTERS = 4_000
const MAX_DOCUMENT_PAYLOAD_BYTES = 4 * 1024 * 1024
const MAX_LATEST_SCAN_PAGES = 32
const QUERY_BATCH_ROWS = 128
// Keep DB-backed IDs distinct from transcript byte offsets while remaining a
// safe 16-digit JavaScript integer accepted by the signed remote protocol.
export const ANTIGRAVITY_DATABASE_CURSOR_BASE = 8_000_000_000_000_000
const SYNTHETIC_CONTEXT_BLOCK = /<(environment_context|permissions|permissions_instructions|collaboration_mode|apps_instructions|plugins_instructions|skills_instructions|system-reminder)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi

interface DatabaseStepRow {
  idx: number
  stepType: number
  payloadBytes: number
  payload: Uint8Array | null
}

interface ParsedStep {
  role: 'user' | 'assistant'
  content: string
}

interface WireField {
  number: number
  bytes: Buffer | null
}

function boundedLimit(value: number): number {
  if (!Number.isSafeInteger(value)) return 12
  return Math.min(MAX_PAGE_ENTRIES, Math.max(1, value))
}

function cleanText(value: string): string {
  return value
    .replace(SYNTHETIC_CONTEXT_BLOCK, ' ')
    .replace(/\r/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
}

function readVarint(buffer: Buffer, start: number): { value: bigint; next: number } | null {
  let value = 0n
  let shift = 0n
  for (let index = 0; index < 10 && start + index < buffer.length; index += 1) {
    const byte = buffer[start + index]
    value |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return { value, next: start + index + 1 }
    shift += 7n
  }
  return null
}

/** Minimal, fail-closed protobuf wire decoder for the two known Agy steps. */
function wireFields(buffer: Buffer): WireField[] | null {
  const fields: WireField[] = []
  let position = 0
  let fieldCount = 0
  while (position < buffer.length && fieldCount < 20_000) {
    const tag = readVarint(buffer, position)
    if (!tag || tag.value <= 0n || tag.value > BigInt(Number.MAX_SAFE_INTEGER)) return null
    position = tag.next
    const number = Number(tag.value >> 3n)
    const wireType = Number(tag.value & 7n)
    if (number <= 0) return null
    if (wireType === 0) {
      const value = readVarint(buffer, position)
      if (!value) return null
      position = value.next
      fields.push({ number, bytes: null })
    } else if (wireType === 1) {
      if (position + 8 > buffer.length) return null
      position += 8
      fields.push({ number, bytes: null })
    } else if (wireType === 5) {
      if (position + 4 > buffer.length) return null
      position += 4
      fields.push({ number, bytes: null })
    } else if (wireType === 2) {
      const lengthValue = readVarint(buffer, position)
      if (!lengthValue || lengthValue.value > BigInt(Number.MAX_SAFE_INTEGER)) return null
      position = lengthValue.next
      const length = Number(lengthValue.value)
      if (length < 0 || position + length > buffer.length) return null
      fields.push({ number, bytes: buffer.subarray(position, position + length) })
      position += length
    } else {
      // Groups are not used by the supported Agy trajectory schema. Refuse a
      // future incompatible encoding instead of guessing across boundaries.
      return null
    }
    fieldCount += 1
  }
  return position === buffer.length && fieldCount < 20_000 ? fields : null
}

function nestedBytes(fields: WireField[], number: number): Buffer[] {
  return fields.filter((field) => field.number === number && field.bytes).map((field) => field.bytes!)
}

function utf8(bytes: Buffer | undefined): string {
  if (!bytes) return ''
  const value = bytes.toString('utf8')
  return value.includes('\ufffd') ? '' : cleanText(value)
}

function parseAgyStep(stepType: number, payloadValue: Uint8Array): ParsedStep | null {
  // Agy 1.1.x stores the concrete step in field 19 (USER_INPUT, enum 14) or
  // field 20 (PLANNER_RESPONSE, enum 15) of the step envelope.
  if (stepType !== 14 && stepType !== 15) return null
  const envelope = wireFields(Buffer.from(payloadValue))
  if (!envelope) return null
  const concrete = nestedBytes(envelope, stepType === 14 ? 19 : 20)[0]
  if (!concrete) return null
  const fields = wireFields(concrete)
  if (!fields) return null
  if (stepType === 14) {
    const content = utf8(nestedBytes(fields, 2)[0])
    return content ? { role: 'user', content } : null
  }
  // Match transcript.jsonl behavior: planner records that contain a tool call
  // are internal traffic, not a user-visible assistant reply.
  if (nestedBytes(fields, 7).length > 0) return null
  const content = utf8(nestedBytes(fields, 1)[0]) || utf8(nestedBytes(fields, 3)[0])
  return content ? { role: 'assistant', content } : null
}

function pageEntry(row: DatabaseStepRow, step: ParsedStep, query: string | null): RemoteHistoryEntry | null {
  if (query && !step.content.toLocaleLowerCase().includes(query.toLocaleLowerCase())) return null
  const characters = Array.from(step.content)
  let text = characters.slice(0, MAX_ENTRY_CHARACTERS).join('')
  if (query && characters.length > MAX_ENTRY_CHARACTERS) {
    const codeUnitIndex = step.content.toLocaleLowerCase().indexOf(query.toLocaleLowerCase())
    const characterIndex = Array.from(step.content.slice(0, Math.max(0, codeUnitIndex))).length
    const queryLength = Math.max(1, Array.from(query).length)
    let start = Math.max(0, characterIndex - Math.floor((MAX_ENTRY_CHARACTERS - queryLength) / 2))
    let end = Math.min(characters.length, start + MAX_ENTRY_CHARACTERS)
    start = Math.max(0, end - MAX_ENTRY_CHARACTERS)
    text = characters.slice(start, end).join('')
  }
  return {
    id: `history-${ANTIGRAVITY_DATABASE_CURSOR_BASE + row.idx}`,
    role: step.role,
    text,
    timestamp: null,
    truncated: characters.length > MAX_ENTRY_CHARACTERS,
  }
}

function openDatabase(databasePath: string): DatabaseSync | null {
  try {
    const database = new DatabaseSync(databasePath, { readOnly: true })
    const columns = database.prepare('PRAGMA table_info(steps)').all() as Array<{ name?: unknown }>
    const names = new Set(columns.map((column) => column.name).filter((name): name is string => typeof name === 'string'))
    if (!['idx', 'step_type', 'step_payload'].every((name) => names.has(name))) {
      database.close()
      return null
    }
    return database
  } catch {
    return null
  }
}

function stepRows(
  database: DatabaseSync,
  direction: RemoteHistoryDirection,
  cursor: number,
): DatabaseStepRow[] {
  const comparison = direction === 'backward' ? '<' : '>='
  const order = direction === 'backward' ? 'DESC' : 'ASC'
  return database.prepare(`
    SELECT idx, step_type AS stepType, length(step_payload) AS payloadBytes,
           NULL AS payload
    FROM steps WHERE idx ${comparison} ? ORDER BY idx ${order} LIMIT ${QUERY_BATCH_ROWS}
  `).all(cursor) as unknown as DatabaseStepRow[]
}

function stepPayload(database: DatabaseSync, idx: number, maximumBytes: number): Uint8Array | null {
  const row = database.prepare(`
    SELECT CASE WHEN length(step_payload) <= ? THEN step_payload ELSE NULL END AS payload
    FROM steps WHERE idx = ? LIMIT 1
  `).get(maximumBytes, idx) as { payload?: unknown } | undefined
  return row?.payload instanceof Uint8Array ? row.payload : null
}

function hasRows(database: DatabaseSync, direction: RemoteHistoryDirection, cursor: number): boolean {
  const comparison = direction === 'backward' ? '<' : '>='
  return Boolean(database.prepare(`SELECT 1 AS present FROM steps WHERE idx ${comparison} ? LIMIT 1`).get(cursor))
}

function databaseExtent(database: DatabaseSync): number {
  const row = database.prepare('SELECT COALESCE(MAX(idx), -1) AS maximum FROM steps').get() as { maximum?: unknown }
  return Number.isSafeInteger(row?.maximum) && Number(row.maximum) >= -1 ? Number(row.maximum) + 1 : 0
}

export function isAntigravityDatabaseHistoryId(value: string): boolean {
  const match = /^history-(\d{1,16})$/.exec(value)
  if (!match) return false
  const offset = Number(match[1])
  return Number.isSafeInteger(offset) && offset >= ANTIGRAVITY_DATABASE_CURSOR_BASE
}

export async function readAntigravityDatabaseHistoryPage(
  databasePath: string,
  cursorValue: number | null,
  limitValue: number,
  direction: RemoteHistoryDirection = 'backward',
  filter: RemoteHistoryFilter = 'all',
  queryValue: string | null = null,
): Promise<SessionHistoryPage | null> {
  const database = openDatabase(databasePath)
  if (!database) return null
  try {
    const extent = databaseExtent(database)
    const supplied = cursorValue == null ? null : Math.trunc(cursorValue)
    const localCursor = supplied == null
      ? direction === 'backward' ? extent : 0
      : supplied >= ANTIGRAVITY_DATABASE_CURSOR_BASE
        ? supplied - ANTIGRAVITY_DATABASE_CURSOR_BASE
        : supplied
    let cursor = Math.min(extent, Math.max(0, localCursor))
    const limit = boundedLimit(limitValue)
    const query = queryValue?.trim() || null
    const entries: Array<{ idx: number; entry: RemoteHistoryEntry }> = []
    let scannedBytes = 0
    let progressed = false

    while (entries.length < limit && scannedBytes < MAX_SCAN_BYTES) {
      const rows = stepRows(database, direction, cursor)
      if (rows.length === 0) break
      for (const row of rows) {
        if (!Number.isSafeInteger(row.idx) || row.idx < 0) continue
        const next = direction === 'backward' ? row.idx : row.idx + 1
        if (direction === 'backward' ? next >= cursor : next <= cursor) continue
        cursor = next
        progressed = true
        if (row.stepType !== 14 && row.stepType !== 15) continue
        const payloadBytes = Number.isSafeInteger(row.payloadBytes) && row.payloadBytes > 0 ? row.payloadBytes : 0
        const remaining = MAX_SCAN_BYTES - scannedBytes
        scannedBytes += Math.min(payloadBytes, remaining)
        if (payloadBytes > remaining) break
        const payload = stepPayload(database, row.idx, remaining)
        if (!payload) continue
        const step = parseAgyStep(row.stepType, payload)
        if (!step || filter === 'user' && step.role !== 'user') continue
        const entry = pageEntry(row, step, query)
        if (entry) entries.push({ idx: row.idx, entry })
        if (entries.length >= limit || scannedBytes >= MAX_SCAN_BYTES) break
      }
      if (rows.length < QUERY_BATCH_ROWS || entries.length >= limit || scannedBytes >= MAX_SCAN_BYTES) break
    }

    if (direction === 'backward') entries.sort((left, right) => left.idx - right.idx)
    const hasMore = progressed && hasRows(database, direction, cursor)
    const nextCursor = hasMore ? ANTIGRAVITY_DATABASE_CURSOR_BASE + cursor : null
    return {
      sourceBytes: ANTIGRAVITY_DATABASE_CURSOR_BASE + extent,
      scannedBytes,
      entries: entries.map((value) => value.entry),
      direction,
      filter,
      query,
      nextCursor,
      nextBefore: direction === 'backward' ? nextCursor : null,
      hasMore,
    }
  } catch {
    return null
  } finally {
    try {
      database.close()
    } catch {
      // Provider may rotate the DB after this read-only snapshot.
    }
  }
}

function exactDocument(database: DatabaseSync, idx: number): SessionMessageDocument | null {
  const row = database.prepare(`
    SELECT idx, step_type AS stepType, length(step_payload) AS payloadBytes,
           CASE WHEN length(step_payload) <= ? THEN step_payload ELSE NULL END AS payload
    FROM steps WHERE idx = ? LIMIT 1
  `).get(MAX_DOCUMENT_PAYLOAD_BYTES, idx) as unknown as DatabaseStepRow | undefined
  if (!row) return null
  if (row.payloadBytes > MAX_DOCUMENT_PAYLOAD_BYTES) throw new SessionMessageDocumentTooLargeError()
  if (!row.payload) return null
  const step = parseAgyStep(row.stepType, row.payload)
  if (!step) return null
  const messageId = `history-${ANTIGRAVITY_DATABASE_CURSOR_BASE + idx}` as const
  return {
    messageId,
    role: step.role,
    timestamp: null,
    fingerprint: createHash('sha256')
      .update('antigravity').update('\0').update(messageId).update('\0').update(step.content).digest('hex'),
    content: step.content,
  }
}

export async function readAntigravityDatabaseMessageDocument(
  databasePath: string,
  selector: 'latest' | `history-${number}`,
): Promise<SessionMessageDocument | null> {
  if (selector !== 'latest' && !isAntigravityDatabaseHistoryId(selector)) return null
  if (selector !== 'latest') {
    const idx = Number(selector.slice('history-'.length)) - ANTIGRAVITY_DATABASE_CURSOR_BASE
    if (!Number.isSafeInteger(idx) || idx < 0) return null
    const database = openDatabase(databasePath)
    if (!database) return null
    try {
      return exactDocument(database, idx)
    } finally {
      try { database.close() } catch { /* provider rotation */ }
    }
  }

  let cursor: number | null = null
  for (let pageNumber = 0; pageNumber < MAX_LATEST_SCAN_PAGES; pageNumber += 1) {
    const page = await readAntigravityDatabaseHistoryPage(databasePath, cursor, MAX_PAGE_ENTRIES, 'backward')
    if (!page) return null
    const latest = [...page.entries].reverse().find((entry) => entry.role === 'assistant')
    if (latest && isAntigravityDatabaseHistoryId(latest.id)) {
      return readAntigravityDatabaseMessageDocument(databasePath, latest.id as `history-${number}`)
    }
    if (!page.hasMore || page.nextCursor == null) return null
    cursor = page.nextCursor
  }
  return null
}
