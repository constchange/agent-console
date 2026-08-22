import { appendFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AntigravitySessionInspector,
  ClaudeSessionInspector,
} from '../core/services/ai-session-inspector'

const temporaryDirectories: string[] = []

async function temporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix))
  temporaryDirectories.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('Claude Code session inspection', () => {
  it('reads human prompts and the latest completed answer from the unique live cwd session', async () => {
    const root = await temporaryRoot('agent-console-claude-session-')
    const procRoot = path.join(root, 'proc')
    const configRoot = path.join(root, '.claude')
    const cwd = '/workspace/claude-project'
    const projectRoot = path.join(configRoot, 'projects', '-workspace-claude-project')
    const sessionId = '019fe14c-e23f-7000-8000-000000000101'
    const sessionPath = path.join(projectRoot, `${sessionId}.jsonl`)
    await mkdir(path.join(procRoot, '812', 'fd'), { recursive: true })
    await mkdir(projectRoot, { recursive: true })
    const firstPrompt = '第一条 Claude 命令要求先阅读整个仓库并解释关键模块之间的关系，然后给出可以验证的修改方案。'
    const latestPrompt = '最近一条 Claude 命令要求完成实现并运行所有测试，确认真实桌面行为没有回归。'
    const completed = 'Claude 已经完成实现、测试和逐项核对，所有需要的功能现在都可以在真实终端中使用。'
    await writeFile(sessionPath, [
      JSON.stringify({ type: 'user', userType: 'external', cwd, sessionId, timestamp: '2026-08-10T09:00:00.000Z', message: { role: 'user', content: firstPrompt } }),
      JSON.stringify({ type: 'assistant', cwd, sessionId, timestamp: '2026-08-10T09:00:01.000Z', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'text', text: 'I will inspect it.' }, { type: 'tool_use', name: 'Read' }] } }),
      JSON.stringify({ type: 'user', cwd, sessionId, timestamp: '2026-08-10T09:00:02.000Z', message: { role: 'user', content: [{ type: 'tool_result', content: 'private tool output' }] } }),
      JSON.stringify({ type: 'user', userType: 'external', cwd, sessionId, timestamp: '2026-08-10T09:01:00.000Z', message: { role: 'user', content: latestPrompt } }),
      JSON.stringify({ type: 'assistant', cwd, sessionId, timestamp: '2026-08-10T09:01:30.000Z', message: { role: 'assistant', stop_reason: null, content: [{ type: 'text', text: completed }] } }),
      JSON.stringify({ type: 'system', subtype: 'turn_duration', cwd, sessionId, timestamp: '2026-08-10T09:01:31.000Z', durationMs: 30_000 }),
    ].join('\n'))

    const inspector = new ClaudeSessionInspector({ procRoot, configRoot })
    await expect(inspector.inspectRuntime({
      pid: 812,
      args: 'claude',
      cwd,
      runtimeSeconds: 120,
    })).resolves.toEqual({
      summary: {
        createdAt: '2026-08-10T09:00:00.000Z',
        workingDirectory: cwd,
        firstPrompt: Array.from(firstPrompt).slice(0, 50).join(''),
        latestPrompt: Array.from(latestPrompt).slice(0, 50).join(''),
        lastCompletedResponse: Array.from(completed).slice(-50).join(''),
        goal: '',
      },
      sessionId,
      taskActive: false,
    })

    const nextPrompt = '追加命令需要马上显示为运行中'
    await appendFile(sessionPath, `\n${JSON.stringify({
      type: 'user', userType: 'external', cwd, sessionId,
      timestamp: '2026-08-10T09:02:00.000Z', message: { role: 'user', content: nextPrompt },
    })}`)
    await expect(inspector.inspectRuntime({ pid: 812, args: 'claude', cwd, runtimeSeconds: 120 }))
      .resolves.toMatchObject({ summary: { latestPrompt: nextPrompt }, taskActive: true })
  })

  it('uses an explicit session id and rejects open JSONL files outside the Claude projects root', async () => {
    const root = await temporaryRoot('agent-console-claude-exact-')
    const procRoot = path.join(root, 'proc')
    const configRoot = path.join(root, '.claude')
    const descriptors = path.join(procRoot, '900', 'fd')
    const projectRoot = path.join(configRoot, 'projects', '-workspace-project')
    const sessionId = '019fe14c-e23f-7000-8000-000000000102'
    await mkdir(descriptors, { recursive: true })
    await mkdir(projectRoot, { recursive: true })
    const outside = path.join(root, 'unrelated.jsonl')
    await writeFile(outside, JSON.stringify({ type: 'user', message: { role: 'user', content: 'do not read' } }))
    await symlink(outside, path.join(descriptors, '17'))
    const sessionPath = path.join(projectRoot, `${sessionId}.jsonl`)
    await writeFile(sessionPath, JSON.stringify({
      type: 'user', userType: 'external', cwd: '/workspace/project', sessionId,
      timestamp: '2026-08-10T09:00:00.000Z', message: { role: 'user', content: 'Use the exact Claude session' },
    }))

    const inspector = new ClaudeSessionInspector({ procRoot, configRoot })
    await expect(inspector.inspectRuntime({
      pid: 900,
      args: `claude --resume ${sessionId}`,
      cwd: '/workspace/project',
      runtimeSeconds: 10,
    }, false)).resolves.toMatchObject({
      sessionId,
      summary: { firstPrompt: 'Use the exact Claude session' },
    })
  })
})

describe('Antigravity CLI session inspection', () => {
  it('associates agy through its exact presence lock and follows the transcript lifecycle', async () => {
    const root = await temporaryRoot('agent-console-antigravity-session-')
    const procRoot = path.join(root, 'proc')
    const appDataRoot = path.join(root, 'antigravity-cli')
    const descriptors = path.join(procRoot, '920', 'fd')
    const sessionId = '8800ced3-72c2-4078-a8af-9c124894410e'
    const presence = path.join(appDataRoot, 'presence', `${sessionId}.lock`)
    const transcript = path.join(appDataRoot, 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl')
    const summaryDatabasePath = path.join(appDataRoot, 'conversation_summaries.db')
    await mkdir(descriptors, { recursive: true })
    await mkdir(path.dirname(presence), { recursive: true })
    await mkdir(path.dirname(transcript), { recursive: true })
    await writeFile(presence, '')
    await symlink(presence, path.join(descriptors, '11'))
    const firstPrompt = '第一条 Antigravity 命令要求分析项目结构并提出实现计划。'
    const completed = 'Antigravity 已完成全部修改并验证了真实进程发现、状态读取和窗口聚焦功能。'
    await writeFile(transcript, [
      JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-08-12T11:19:01Z', content: firstPrompt }),
      JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-08-12T11:19:02Z', thinking: 'Working', tool_calls: [{ name: 'view_file' }] }),
      JSON.stringify({ step_index: 2, source: 'MODEL', type: 'VIEW_FILE', status: 'DONE', created_at: '2026-08-12T11:19:03Z', content: 'private tool output' }),
      JSON.stringify({ step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-08-12T11:19:04Z', thinking: completed }),
    ].join('\n'))
    const database = new DatabaseSync(summaryDatabasePath)
    database.exec('CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, not_fully_idle NUMERIC, killed NUMERIC)')
    database.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?)').run(sessionId, 0, 0)
    database.close()

    const inspector = new AntigravitySessionInspector({ procRoot, appDataRoot, summaryDatabasePath })
    await expect(inspector.inspectRuntime({ pid: 920, args: 'agy' })).resolves.toEqual({
      summary: {
        createdAt: '2026-08-12T11:19:01Z',
        workingDirectory: '',
        firstPrompt,
        latestPrompt: firstPrompt,
        lastCompletedResponse: Array.from(completed).slice(-50).join(''),
        goal: '',
      },
      sessionId,
      taskActive: false,
    })

    const latestPrompt = '现在继续完成下一项 Antigravity 任务'
    await appendFile(transcript, `\n${JSON.stringify({
      step_index: 4, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE',
      created_at: '2026-08-12T11:20:00Z', content: latestPrompt,
    })}`)
    await expect(inspector.inspectRuntime({ pid: 920, args: 'agy' })).resolves.toMatchObject({
      summary: { latestPrompt },
      taskActive: true,
    })
  })

  it('does not accept a presence lock outside the Antigravity CLI data root', async () => {
    const root = await temporaryRoot('agent-console-antigravity-boundary-')
    const procRoot = path.join(root, 'proc')
    const appDataRoot = path.join(root, 'antigravity-cli')
    const descriptors = path.join(procRoot, '930', 'fd')
    await mkdir(descriptors, { recursive: true })
    const outside = path.join(root, '8800ced3-72c2-4078-a8af-9c124894410e.lock')
    await writeFile(outside, '')
    await symlink(outside, path.join(descriptors, '9'))
    const inspector = new AntigravitySessionInspector({ procRoot, appDataRoot })
    await expect(inspector.inspectRuntime({ pid: 930, args: 'agy' })).resolves.toBeNull()
  })

  it('preserves the exact Antigravity conversation id before a transcript is created', async () => {
    const root = await temporaryRoot('agent-console-antigravity-empty-')
    const procRoot = path.join(root, 'proc')
    const appDataRoot = path.join(root, 'antigravity-cli')
    const descriptors = path.join(procRoot, '940', 'fd')
    const sessionId = '9900ced3-72c2-4078-a8af-9c124894410e'
    const presence = path.join(appDataRoot, 'presence', `${sessionId}.lock`)
    const conversation = path.join(appDataRoot, 'conversations', `${sessionId}.db`)
    await mkdir(descriptors, { recursive: true })
    await mkdir(path.dirname(presence), { recursive: true })
    await mkdir(path.dirname(conversation), { recursive: true })
    await writeFile(presence, '')
    await writeFile(conversation, '')
    await symlink(presence, path.join(descriptors, '7'))

    const inspector = new AntigravitySessionInspector({ procRoot, appDataRoot })
    await expect(inspector.inspectRuntime({ pid: 940, args: 'agy' })).resolves.toMatchObject({
      sessionId,
      summary: { createdAt: expect.any(String), firstPrompt: '', latestPrompt: '' },
    })
  })
})
