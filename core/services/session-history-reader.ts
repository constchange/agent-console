import { promises as fs } from 'node:fs'
import type {
  RemoteHistoryEntry,
  RemoteHistoryProvider,
} from '../../shared/remote-protocol'

const MAX_SCAN_BYTES = 512 * 1024
const MAX_ENTRY_CHARACTERS = 4_000
const MAX_PAGE_ENTRIES = 20
const SYNTHETIC_CONTEXT_BLOCK = /<(environment_context|permissions|permissions_instructions|collaboration_mode|apps_instructions|plugins_instructions|skills_instructions|system-reminder)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi

interface HistoryCandidate extends RemoteHistoryEntry {
  offset: number
  schema: 'primary' | 'fallback'
}

export interface SessionHistoryPage {
  sourceBytes: number
  scannedBytes: number
  entries: RemoteHistoryEntry[]
  nextBefore: number | null
  hasMore: boolean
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

function cleanHistoryText(value: unknown): { text: string; truncated: boolean } | null {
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
    truncated: characters.length > MAX_ENTRY_CHARACTERS,
  }
}

function candidate(
  offset: number,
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
    schema,
  }
}

function codexCandidate(record: Record<string, unknown>, offset: number): HistoryCandidate | null {
  const payload = objectValue(record.payload)
  if (!payload) return null
  if (record.type === 'event_msg' && payload.type === 'user_message') {
    return candidate(offset, 'user', payload.message ?? payload.content, record.timestamp)
  }
  if (record.type === 'event_msg' && payload.type === 'agent_message') {
    return candidate(offset, 'assistant', payload.message ?? payload.content, record.timestamp)
  }
  if (record.type !== 'response_item' || payload.type !== 'message') return null
  if (payload.role !== 'user' && payload.role !== 'assistant') return null
  return candidate(offset, payload.role, payload.content, record.timestamp, 'fallback')
}

function claudeCandidate(record: Record<string, unknown>, offset: number): HistoryCandidate | null {
  const message = objectValue(record.message)
  if (!message || record.isMeta === true) return null
  if (record.type === 'user' && message.role === 'user') {
    return candidate(offset, 'user', message.content, record.timestamp)
  }
  if (record.type === 'assistant' && message.role === 'assistant') {
    return candidate(offset, 'assistant', message.content, record.timestamp)
  }
  return null
}

function antigravityCandidate(record: Record<string, unknown>, offset: number): HistoryCandidate | null {
  if (record.type === 'USER_INPUT' && record.source === 'USER_EXPLICIT') {
    return candidate(offset, 'user', record.content, record.created_at ?? record.timestamp)
  }
  if (record.source !== 'MODEL' || record.type !== 'PLANNER_RESPONSE') return null
  if (Array.isArray(record.tool_calls) && record.tool_calls.length > 0) return null
  return candidate(
    offset,
    'assistant',
    typeof record.content === 'string' ? record.content : record.thinking,
    record.created_at ?? record.timestamp,
  )
}

function parseCandidate(
  provider: RemoteHistoryProvider,
  line: string,
  offset: number,
): HistoryCandidate | null {
  try {
    const record = objectValue(JSON.parse(line))
    if (!record) return null
    if (provider === 'codex') return codexCandidate(record, offset)
    if (provider === 'claude') return claudeCandidate(record, offset)
    return antigravityCandidate(record, offset)
  } catch {
    return null
  }
}

function boundedLimit(value: number): number {
  if (!Number.isSafeInteger(value)) return 12
  return Math.min(MAX_PAGE_ENTRIES, Math.max(1, value))
}

/**
 * Reads at most 512 KiB from one Core-resolved transcript. Cursors always move
 * backwards even across a single gigantic JSONL record, so a tool-output line
 * can be skipped without ever allocating or parsing the complete line.
 */
export async function readSessionHistoryPage(
  filePath: string,
  provider: RemoteHistoryProvider,
  beforeValue: number | null,
  limitValue: number,
): Promise<SessionHistoryPage | null> {
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const stats = await handle.stat()
    if (!stats.isFile() || !Number.isSafeInteger(stats.size)) return null
    const sourceBytes = stats.size
    const before = beforeValue == null
      ? sourceBytes
      : Math.min(sourceBytes, Math.max(0, Math.trunc(beforeValue)))
    if (before === 0) {
      return { sourceBytes, scannedBytes: 0, entries: [], nextBefore: null, hasMore: false }
    }

    const start = Math.max(0, before - MAX_SCAN_BYTES)
    const buffer = Buffer.alloc(before - start)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
    const chunk = buffer.subarray(0, bytesRead)
    let firstComplete = 0
    if (start > 0) {
      const firstBreak = chunk.indexOf(0x0a)
      firstComplete = firstBreak < 0 ? chunk.length : firstBreak + 1
    }
    let completeEnd = chunk.length
    if (before < sourceBytes) {
      const lastBreak = chunk.lastIndexOf(0x0a)
      completeEnd = lastBreak < firstComplete ? firstComplete : lastBreak + 1
    }

    const candidates: HistoryCandidate[] = []
    let lineStart = firstComplete
    for (let index = firstComplete; index <= completeEnd; index += 1) {
      const atEnd = index === completeEnd
      if (!atEnd && chunk[index] !== 0x0a) continue
      const lineEnd = atEnd ? completeEnd : index
      if (lineEnd > lineStart) {
        const parsed = parseCandidate(
          provider,
          chunk.subarray(lineStart, lineEnd).toString('utf8'),
          start + lineStart,
        )
        if (parsed) candidates.push(parsed)
      }
      lineStart = index + 1
    }

    // Modern Codex rollouts include display-oriented event_msg records as well
    // as lower-level response_item records. Prefer the former for the entire
    // bounded page; response_item remains a fallback for older rollouts.
    const preferred = provider === 'codex' && candidates.some((entry) => entry.schema === 'primary')
      ? candidates.filter((entry) => entry.schema === 'primary')
      : candidates
    const limit = boundedLimit(limitValue)
    const selected = preferred.slice(-limit)
    const entries = selected.map(({ offset: _offset, schema: _schema, ...entry }) => entry)
    const earliestOffset = selected[0]?.offset
    const nextBefore = earliestOffset != null && (start > 0 || preferred.length > selected.length)
      ? earliestOffset
      : start > 0 ? start : null
    return {
      sourceBytes,
      scannedBytes: bytesRead,
      entries,
      nextBefore,
      hasMore: nextBefore != null && nextBefore > 0,
    }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}
