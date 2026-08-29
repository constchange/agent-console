import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  readSessionHistoryPage,
  readSessionHistorySourcePage,
  readSessionMessageDocument,
  readSessionMessageDocumentFromSource,
} from '../core/services/session-history-reader'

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

  it('does not present injected AGENTS instructions as a user command', async () => {
    const filePath = await transcript([
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{
            type: 'input_text',
            input_text: '# AGENTS.md instructions for /workspace/project\n<INSTRUCTIONS>\nsynthetic context\n</INSTRUCTIONS>',
          }],
        },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', input_text: 'actual first command' }],
        },
      }),
    ])

    const page = await readSessionHistoryPage(filePath, 'codex', null, 12, 'forward', 'user')
    expect(page?.entries.map((entry) => entry.text)).toEqual(['actual first command'])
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

  it('pages from the beginning toward newer messages and filters to user commands in either direction', async () => {
    const filePath = await transcript(Array.from({ length: 6 }, (_, index) => JSON.stringify({
      timestamp: `2026-08-21T02:30:0${index}.000Z`,
      type: 'event_msg',
      payload: {
        type: index % 2 === 0 ? 'user_message' : 'agent_message',
        message: `${index % 2 === 0 ? 'command' : 'answer'}-${index + 1}`,
      },
    })))

    const first = await readSessionHistoryPage(filePath, 'codex', null, 2, 'forward', 'all')
    expect(first).toMatchObject({ direction: 'forward', filter: 'all', hasMore: true, nextBefore: null })
    expect(first?.entries.map((entry) => entry.text)).toEqual(['command-1', 'answer-2'])
    const second = await readSessionHistoryPage(filePath, 'codex', first!.nextCursor, 2, 'forward', 'all')
    expect(second?.entries.map((entry) => entry.text)).toEqual(['command-3', 'answer-4'])
    expect(second!.nextCursor).toBeGreaterThan(first!.nextCursor!)

    const newestCommands = await readSessionHistoryPage(filePath, 'codex', null, 2, 'backward', 'user')
    expect(newestCommands).toMatchObject({ direction: 'backward', filter: 'user', hasMore: true })
    expect(newestCommands?.entries.map((entry) => entry.text)).toEqual(['command-3', 'command-5'])
    const oldestCommands = await readSessionHistoryPage(filePath, 'codex', null, 2, 'forward', 'user')
    expect(oldestCommands?.entries.map((entry) => entry.text)).toEqual(['command-1', 'command-3'])
  })

  it('searches user and assistant history literally, case-insensitively and in either direction', async () => {
    const filePath = await transcript([
      JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'unrelated opening' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'First Needle answer' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'needle command from user' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'unrelated closing' } }),
    ])

    const newest = await readSessionHistoryPage(filePath, 'codex', null, 1, 'backward', 'all', 'NEEDLE')
    expect(newest).toMatchObject({ query: 'NEEDLE', hasMore: true })
    expect(newest?.entries.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: 'user', text: 'needle command from user' },
    ])
    const older = await readSessionHistoryPage(filePath, 'codex', newest!.nextCursor, 1, 'backward', 'all', 'NEEDLE')
    expect(older?.entries.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: 'assistant', text: 'First Needle answer' },
    ])

    const usersOnly = await readSessionHistoryPage(filePath, 'codex', null, 12, 'forward', 'user', 'needle')
    expect(usersOnly).toMatchObject({ direction: 'forward', filter: 'user', query: 'needle' })
    expect(usersOnly?.entries.map((entry) => entry.text)).toEqual(['needle command from user'])
  })

  it('returns a bounded excerpt containing a match near the end of a long message', async () => {
    const filePath = await transcript([JSON.stringify({
      type: 'event_msg',
      payload: { type: 'agent_message', message: `${'前'.repeat(4_500)}远端关键词${'后'.repeat(1_000)}` },
    })])
    const page = await readSessionHistoryPage(filePath, 'codex', null, 12, 'backward', 'all', '远端关键词')
    expect(page?.entries).toHaveLength(1)
    expect(page?.entries[0].text).toContain('远端关键词')
    expect(Array.from(page!.entries[0].text)).toHaveLength(4_000)
    expect(page?.entries[0].truncated).toBe(true)
  })

  it('can resume from a previous forward EOF after the live transcript grows', async () => {
    const filePath = await transcript([
      JSON.stringify({
        timestamp: '2026-08-21T02:45:00.000Z',
        type: 'event_msg',
        payload: { type: 'user_message', message: 'initial command' },
      }),
    ])

    const caughtUp = await readSessionHistoryPage(filePath, 'codex', null, 12, 'forward', 'all')
    expect(caughtUp?.entries.map((entry) => entry.text)).toEqual(['initial command'])
    expect(caughtUp).toMatchObject({ hasMore: false, nextCursor: null })

    const oldEnd = caughtUp!.sourceBytes
    await fs.appendFile(filePath, `${JSON.stringify({
      timestamp: '2026-08-21T02:45:01.000Z',
      type: 'event_msg',
      payload: { type: 'agent_message', message: 'newly appended answer' },
    })}\n`, 'utf8')

    const update = await readSessionHistoryPage(filePath, 'codex', oldEnd, 12, 'forward', 'all')
    expect(update?.entries.map((entry) => entry.text)).toEqual(['newly appended answer'])
    expect(update?.sourceBytes).toBeGreaterThan(oldEnd)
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

    let cursor: number | null = null
    const forwardVisible: string[] = []
    const forwardCursors: number[] = []
    for (let pageNumber = 0; pageNumber < 5; pageNumber += 1) {
      const page = await readSessionHistoryPage(filePath, 'codex', cursor, 12, 'forward', 'all')
      expect(page).not.toBeNull()
      expect(page!.scannedBytes).toBeLessThanOrEqual(512 * 1024)
      forwardVisible.push(...page!.entries.map((entry) => entry.text))
      if (!page!.hasMore) break
      expect(page!.nextCursor).not.toBeNull()
      forwardCursors.push(page!.nextCursor!)
      cursor = page!.nextCursor
    }
    expect(forwardVisible).toEqual(['oldest visible message', 'newest visible message'])
    expect(forwardCursors.every((value, index) => index === 0 || value > forwardCursors[index - 1])).toBe(true)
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

  it('retrieves the complete selected message and resolves only the latest assistant reply', async () => {
    const firstLine = JSON.stringify({
      timestamp: '2026-08-21T05:00:00Z',
      type: 'event_msg', payload: { type: 'user_message', message: '# Full prompt\n\n$y=1$' },
    })
    const latestContent = `# Complete reply\n\n$$E=mc^2$$\n\n${'完整正文'.repeat(1_600)}`
    const filePath = await transcript([
      firstLine,
      JSON.stringify({
        timestamp: '2026-08-21T05:00:01Z',
        type: 'event_msg', payload: { type: 'agent_message', message: latestContent },
      }),
    ])

    const selected = await readSessionMessageDocument(filePath, 'codex', 'history-0')
    expect(selected).toMatchObject({
      messageId: 'history-0', role: 'user', content: '# Full prompt\n\n$y=1$',
    })
    const latest = await readSessionMessageDocument(filePath, 'codex', 'latest')
    expect(latest).toMatchObject({ role: 'assistant', content: latestContent })
    expect(latest?.messageId).toBe(`history-${Buffer.byteLength(firstLine, 'utf8') + 1}`)
    expect(latest?.content.length).toBeGreaterThan(4_000)
    expect(latest?.fingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(await readSessionMessageDocument(filePath, 'codex', 'history-1')).toBeNull()
  })

  it('pages a fork chain as one virtual history while honoring the exact parent byte boundary', async () => {
    const parentBeforeFork = [
      JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'parent question' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'parent answer' } }),
    ].join('\n') + '\n'
    const parentPath = await transcript([])
    await fs.writeFile(parentPath, parentBeforeFork + `${JSON.stringify({
      type: 'event_msg', payload: { type: 'agent_message', message: 'must not leak from the parent after fork' },
    })}\n`)
    const childPath = await transcript([
      JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'child question' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'child answer' } }),
    ])
    const parentBytes = Buffer.byteLength(parentBeforeFork)
    const source = { segments: [
      { filePath: parentPath, maxBytes: parentBytes },
      { filePath: childPath, maxBytes: null },
    ] }

    const newest = await readSessionHistorySourcePage(source, 'codex', null, 2)
    expect(newest?.entries.map((entry) => entry.text)).toEqual(['child question', 'child answer'])
    expect(newest).toMatchObject({ hasMore: true, nextCursor: parentBytes, sourceBytes: parentBytes + (await fs.stat(childPath)).size })
    const older = await readSessionHistorySourcePage(source, 'codex', newest!.nextCursor, 2)
    expect(older?.entries.map((entry) => entry.text)).toEqual(['parent question', 'parent answer'])
    expect(older?.entries.some((entry) => entry.text.includes('must not leak'))).toBe(false)

    const first = await readSessionHistorySourcePage(source, 'codex', null, 2, 'forward')
    expect(first?.entries.map((entry) => entry.text)).toEqual(['parent question', 'parent answer'])
    const later = await readSessionHistorySourcePage(source, 'codex', first!.nextCursor, 2, 'forward')
    expect(later?.entries.map((entry) => entry.text)).toEqual(['child question', 'child answer'])
    expect(later?.entries[0].id).toBe(`history-${parentBytes}`)

    const selected = await readSessionMessageDocumentFromSource(
      source,
      'codex',
      later!.entries[0].id as `history-${number}`,
    )
    expect(selected).toMatchObject({ messageId: `history-${parentBytes}`, content: 'child question' })
    await expect(readSessionMessageDocumentFromSource(source, 'codex', 'latest'))
      .resolves.toMatchObject({ content: 'child answer' })
  })
})
