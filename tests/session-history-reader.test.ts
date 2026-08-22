import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readSessionHistoryPage } from '../core/services/session-history-reader'

const directories: string[] = []

async function transcript(lines: string[]): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-console-history-'))
  directories.push(directory)
  const filePath = path.join(directory, 'session.jsonl')
  await fs.writeFile(filePath, `${lines.join('\n')}\n`, 'utf8')
  return filePath
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })))
})

describe('bounded provider transcript history', () => {
  it('pages Codex messages backwards without returning duplicate low-level records', async () => {
    const lines: string[] = []
    for (let index = 1; index <= 5; index += 1) {
      lines.push(JSON.stringify({
        timestamp: `2026-08-21T00:00:0${index}.000Z`,
        type: 'event_msg',
        payload: { type: index % 2 ? 'user_message' : 'agent_message', message: `primary-${index}` },
      }))
      lines.push(JSON.stringify({
        timestamp: `2026-08-21T00:00:0${index}.000Z`,
        type: 'response_item',
        payload: { type: 'message', role: index % 2 ? 'user' : 'assistant', content: `fallback-${index}` },
      }))
    }
    const filePath = await transcript(lines)

    const latest = await readSessionHistoryPage(filePath, 'codex', null, 2)
    expect(latest?.entries.map((entry) => entry.text)).toEqual(['primary-4', 'primary-5'])
    expect(latest?.hasMore).toBe(true)
    const older = await readSessionHistoryPage(filePath, 'codex', latest!.nextBefore, 2)
    expect(older?.entries.map((entry) => entry.text)).toEqual(['primary-2', 'primary-3'])
    expect(older?.entries.every((entry) => !entry.text.startsWith('fallback'))).toBe(true)
  })

  it('parses Claude and Antigravity user/assistant records and omits tool traffic', async () => {
    const claudePath = await transcript([
      JSON.stringify({ type: 'user', timestamp: '2026-08-21T01:00:00Z', message: { role: 'user', content: 'Claude question' } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-08-21T01:00:01Z', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Read' }] } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-08-21T01:00:02Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Claude answer' }] } }),
    ])
    const claude = await readSessionHistoryPage(claudePath, 'claude', null, 12)
    expect(claude?.entries.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: 'user', text: 'Claude question' },
      { role: 'assistant', text: 'Claude answer' },
    ])

    const antigravityPath = await transcript([
      JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Gemini question', created_at: '2026-08-21T02:00:00Z' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'tool planning', tool_calls: [{ name: 'run' }] }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'Gemini answer', tool_calls: [], created_at: '2026-08-21T02:00:01Z' }),
    ])
    const antigravity = await readSessionHistoryPage(antigravityPath, 'antigravity', null, 12)
    expect(antigravity?.entries.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: 'user', text: 'Gemini question' },
      { role: 'assistant', text: 'Gemini answer' },
    ])
  })

  it('skips a gigantic JSONL tool record while every request remains bounded and makes progress', async () => {
    const filePath = await transcript([
      JSON.stringify({
        timestamp: '2026-08-21T03:00:00Z',
        type: 'event_msg', payload: { type: 'user_message', message: 'oldest visible message' },
      }),
      JSON.stringify({ type: 'response_item', payload: { type: 'tool_result', output: 'x'.repeat(700 * 1024) } }),
      JSON.stringify({
        timestamp: '2026-08-21T03:00:02Z',
        type: 'event_msg', payload: { type: 'agent_message', message: 'newest visible message' },
      }),
    ])

    let before: number | null = null
    const visible: string[] = []
    const cursors: number[] = []
    for (let pageNumber = 0; pageNumber < 5; pageNumber += 1) {
      const page = await readSessionHistoryPage(filePath, 'codex', before, 12)
      expect(page).not.toBeNull()
      expect(page!.scannedBytes).toBeLessThanOrEqual(512 * 1024)
      visible.push(...page!.entries.map((entry) => entry.text))
      if (!page!.hasMore) break
      expect(page!.nextBefore).not.toBeNull()
      cursors.push(page!.nextBefore!)
      before = page!.nextBefore
    }
    expect(visible).toEqual(['newest visible message', 'oldest visible message'])
    expect(cursors.every((cursor, index) => index === 0 || cursor < cursors[index - 1])).toBe(true)
  })

  it('bounds an individual display message to 4000 Unicode characters', async () => {
    const filePath = await transcript([JSON.stringify({
      timestamp: '2026-08-21T04:00:00Z',
      type: 'event_msg', payload: { type: 'user_message', message: '界'.repeat(5_000) },
    })])
    const page = await readSessionHistoryPage(filePath, 'codex', null, 12)
    expect(Array.from(page!.entries[0].text)).toHaveLength(4_000)
    expect(page!.entries[0].truncated).toBe(true)
  })
})
