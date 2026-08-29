import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { SessionRecoveryResolver } from '../core/services/session-recovery-resolver'
import type { AgentConfig } from '../shared/types'

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'agent-console-recovery-'))
  const codex = path.join(root, 'codex')
  const claude = path.join(root, 'claude')
  const antigravity = path.join(root, 'antigravity')
  await Promise.all([mkdir(codex), mkdir(claude), mkdir(antigravity)])
  return { root, codex, claude, antigravity }
}

function agent(kind: AgentConfig['kind'], name: string): Pick<AgentConfig, 'kind' | 'name' | 'cwd'> {
  return { kind, name, cwd: '/workspace/project' }
}

describe('SessionRecoveryResolver', () => {
  it('finds the unique Codex conversation by the Agent name and first real prompt', async () => {
    const directories = await fixture()
    const id = '019fdd30-d321-7db0-b6f6-82c0631609a9'
    await writeFile(path.join(directories.codex, `rollout-${id}.jsonl`), [
      JSON.stringify({ type: 'session_meta', payload: { id, cwd: '/workspace/project' } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context><cwd>/workspace/project</cwd></environment_context>' }] } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '调整 MVP_Training 数据库中的试卷题目数据结构' }] } }),
    ].join('\n'))

    const resolver = new SessionRecoveryResolver({
      codexSessionRoots: [directories.codex],
      codexStateDatabasePath: path.join(directories.root, 'missing-state.sqlite'),
      claudeProjectsRoot: directories.claude,
      antigravityBrainRoot: directories.antigravity,
      cacheMilliseconds: 0,
    })

    await expect(resolver.resolve(agent('codex', '调整 MVP_Training 数据库中的试卷题目数据结构')))
      .resolves.toEqual({ provider: 'codex', sessionId: id, matchedBy: 'local-history' })
  })

  it('uses the compact Codex thread index and Agent observation time for renamed historical tasks', async () => {
    const directories = await fixture()
    const databasePath = path.join(directories.root, 'state.sqlite')
    const database = new DatabaseSync(databasePath)
    database.exec(`
      CREATE TABLE threads (
        id TEXT PRIMARY KEY, cwd TEXT, title TEXT, name TEXT,
        first_user_message TEXT, preview TEXT,
        created_at INTEGER, updated_at INTEGER,
        created_at_ms INTEGER, updated_at_ms INTEGER
      ) STRICT;
    `)
    const insert = database.prepare(`
      INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const targetId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
    insert.run(
      targetId,
      '/workspace/projects/MVP_Training',
      '这是一个题库训练系统，请导出后端数据库的完整结构',
      null,
      '读取项目文档并研究 Supabase 数据库和题目结构',
      '',
      1_786_000_000,
      1_787_000_000,
      1_786_000_000_000,
      1_787_000_000_000,
    )
    insert.run(
      'ffffffff-ffff-4fff-8fff-ffffffffffff',
      '/workspace/projects/MVP_Training',
      '请按照总控文件打包上传 TeX 试卷题目',
      'MVP Training TeX 发布',
      '制作 JSON 和 PNG 文件',
      '',
      1_788_000_000,
      1_788_100_000,
      1_788_000_000_000,
      1_788_100_000_000,
    )
    database.close()

    const resolver = new SessionRecoveryResolver({
      codexSessionRoots: [directories.codex],
      codexStateDatabasePath: databasePath,
      claudeProjectsRoot: directories.claude,
      antigravityBrainRoot: directories.antigravity,
      cacheMilliseconds: 0,
    })
    await expect(resolver.resolve(
      agent('codex', '调整 MVP_Training 数据库中的试卷题目数据结构'),
      { firstSeenAt: new Date(1_786_500_000_000).toISOString() },
    )).resolves.toEqual({ provider: 'codex', sessionId: targetId, matchedBy: 'local-history' })
  })

  it('supports Claude and Antigravity history formats', async () => {
    const directories = await fixture()
    const claudeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const claudeProject = path.join(directories.claude, '-workspace-project')
    await mkdir(claudeProject)
    await writeFile(path.join(claudeProject, `${claudeId}.jsonl`), JSON.stringify({
      type: 'user',
      sessionId: claudeId,
      cwd: '/workspace/project',
      message: { role: 'user', content: '修复支付服务的并发写入问题' },
    }))

    const antigravityId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const antigravityLogs = path.join(directories.antigravity, antigravityId, '.system_generated', 'logs')
    await mkdir(antigravityLogs, { recursive: true })
    await writeFile(path.join(antigravityLogs, 'transcript.jsonl'), JSON.stringify({
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '检查生产发布流程中的回滚步骤',
      cwd: '/workspace/project',
    }))

    const resolver = new SessionRecoveryResolver({
      codexSessionRoots: [directories.codex],
      codexStateDatabasePath: path.join(directories.root, 'missing-state.sqlite'),
      claudeProjectsRoot: directories.claude,
      antigravityBrainRoot: directories.antigravity,
      cacheMilliseconds: 0,
    })

    await expect(resolver.resolve(agent('claude', '修复支付服务的并发写入问题')))
      .resolves.toMatchObject({ provider: 'claude', sessionId: claudeId })
    await expect(resolver.resolve(agent('antigravity', '检查生产发布流程中的回滚步骤')))
      .resolves.toMatchObject({ provider: 'antigravity', sessionId: antigravityId })
  })

  it('verifies exact provider IDs, including an Antigravity DB-only conversation', async () => {
    const directories = await fixture()
    const codexId = '11111111-1111-4111-8111-111111111111'
    const claudeId = '22222222-2222-4222-8222-222222222222'
    const antigravityId = '33333333-3333-4333-8333-333333333333'
    await writeFile(path.join(directories.codex, `rollout-${codexId}.jsonl`), '{}\n')
    const claudeProject = path.join(directories.claude, '-workspace-project')
    await mkdir(claudeProject)
    await writeFile(path.join(claudeProject, `${claudeId}.jsonl`), '{}\n')
    const conversations = path.join(directories.root, 'conversations')
    await mkdir(conversations)
    await writeFile(path.join(conversations, `${antigravityId}.db`), 'provider-owned-db')

    const resolver = new SessionRecoveryResolver({
      codexSessionRoots: [directories.codex],
      codexStateDatabasePath: path.join(directories.root, 'missing-state.sqlite'),
      claudeProjectsRoot: directories.claude,
      antigravityBrainRoot: directories.antigravity,
      cacheMilliseconds: 0,
    })
    await expect(resolver.resolveExact('codex', codexId))
      .resolves.toEqual({ provider: 'codex', sessionId: codexId, matchedBy: 'local-history' })
    await expect(resolver.resolveExact('claude', claudeId))
      .resolves.toEqual({ provider: 'claude', sessionId: claudeId, matchedBy: 'local-history' })
    await expect(resolver.resolveExact('antigravity', antigravityId))
      .resolves.toEqual({ provider: 'antigravity', sessionId: antigravityId, matchedBy: 'local-history' })
    await expect(resolver.resolveExact('codex', antigravityId)).resolves.toBeNull()
  })

  it('fails closed when equally strong conversations or only a generic Agent name are available', async () => {
    const directories = await fixture()
    for (const id of [
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    ]) {
      await writeFile(path.join(directories.codex, `${id}.jsonl`), [
        JSON.stringify({ type: 'session_meta', payload: { id, cwd: '/workspace/project' } }),
        JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '相同的历史任务名称' }] } }),
      ].join('\n'))
    }
    const resolver = new SessionRecoveryResolver({
      codexSessionRoots: [directories.codex],
      codexStateDatabasePath: path.join(directories.root, 'missing-state.sqlite'),
      claudeProjectsRoot: directories.claude,
      antigravityBrainRoot: directories.antigravity,
      cacheMilliseconds: 0,
    })

    await expect(resolver.resolve(agent('codex', '相同的历史任务名称'))).resolves.toBeNull()
    await expect(resolver.resolve(agent('codex', 'Codex · codex11'))).resolves.toBeNull()
  })
})
