import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ANTIGRAVITY_DATABASE_CURSOR_BASE,
  readAntigravityDatabaseHistoryPage,
  readAntigravityDatabaseMessageDocument,
} from '../core/services/antigravity-database-history-reader'

const directories: string[] = []

function varint(value: number): Buffer {
  const bytes: number[] = []
  let current = BigInt(value)
  do {
    let byte = Number(current & 0x7fn)
    current >>= 7n
    if (current > 0n) byte |= 0x80
    bytes.push(byte)
  } while (current > 0n)
  return Buffer.from(bytes)
}

function bytesField(number: number, value: Buffer | string): Buffer {
  const content = typeof value === 'string' ? Buffer.from(value, 'utf8') : value
  return Buffer.concat([varint(number * 8 + 2), varint(content.length), content])
}

function integerField(number: number, value: number): Buffer {
  return Buffer.concat([varint(number * 8), varint(value)])
}

function agyStep(type: 14 | 15, content: string, toolCall = false): Buffer {
  const concrete = type === 14
    ? bytesField(2, content)
    : Buffer.concat([
        bytesField(type === 15 ? 1 : 3, content),
        ...(toolCall ? [bytesField(7, bytesField(2, 'view_file'))] : []),
      ])
  return Buffer.concat([integerField(1, type), integerField(4, 3), bytesField(type === 14 ? 19 : 20, concrete)])
}

async function databaseFixture(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-console-agy-db-history-'))
  directories.push(directory)
  const databasePath = path.join(directory, 'conversation.db')
  const database = new DatabaseSync(databasePath)
  database.exec(`
    CREATE TABLE steps (
      idx INTEGER PRIMARY KEY,
      step_type INTEGER NOT NULL,
      step_payload BLOB
    ) STRICT;
  `)
  const insert = database.prepare('INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)')
  insert.run(0, 14, agyStep(14, 'first user question'))
  insert.run(1, 15, agyStep(15, 'internal tool planning', true))
  insert.run(2, 15, agyStep(15, 'first visible answer'))
  insert.run(3, 14, agyStep(14, 'latest needle command'))
  insert.run(4, 15, agyStep(15, '# Final answer\n\n$$E=mc^2$$'))
  database.close()
  return databasePath
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })))
})

describe('Antigravity trajectory database history fallback', () => {
  it('pages only user-visible Agy protobuf steps in both directions', async () => {
    const databasePath = await databaseFixture()
    const newest = await readAntigravityDatabaseHistoryPage(databasePath, null, 2)
    expect(newest?.entries.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: 'user', text: 'latest needle command' },
      { role: 'assistant', text: '# Final answer\n\n$$E=mc^2$$' },
    ])
    expect(newest?.hasMore).toBe(true)
    expect(newest?.nextCursor).toBe(ANTIGRAVITY_DATABASE_CURSOR_BASE + 3)
    const older = await readAntigravityDatabaseHistoryPage(databasePath, newest!.nextCursor, 12)
    expect(older?.entries.map((entry) => entry.text)).toEqual(['first user question', 'first visible answer'])
    expect(older?.entries.some((entry) => entry.text.includes('tool'))).toBe(false)

    const oldest = await readAntigravityDatabaseHistoryPage(databasePath, null, 2, 'forward')
    expect(oldest?.entries.map((entry) => entry.text)).toEqual(['first user question', 'first visible answer'])
    const newer = await readAntigravityDatabaseHistoryPage(databasePath, oldest!.nextCursor, 2, 'forward')
    expect(newer?.entries.map((entry) => entry.text)).toEqual(['latest needle command', '# Final answer\n\n$$E=mc^2$$'])
  })

  it('supports user-only search and complete-message lookup without a derived JSONL', async () => {
    const databasePath = await databaseFixture()
    const search = await readAntigravityDatabaseHistoryPage(databasePath, null, 12, 'backward', 'user', 'NEEDLE')
    expect(search?.entries).toHaveLength(1)
    expect(search?.entries[0]).toMatchObject({ role: 'user', text: 'latest needle command' })

    const selectedId = `history-${ANTIGRAVITY_DATABASE_CURSOR_BASE + 3}` as const
    await expect(readAntigravityDatabaseMessageDocument(databasePath, selectedId))
      .resolves.toMatchObject({ messageId: selectedId, role: 'user', content: 'latest needle command' })
    await expect(readAntigravityDatabaseMessageDocument(databasePath, 'latest'))
      .resolves.toMatchObject({ role: 'assistant', content: '# Final answer\n\n$$E=mc^2$$' })
  })
})
