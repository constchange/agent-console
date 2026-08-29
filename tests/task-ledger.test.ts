import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentStatus, RuntimeAgent, RuntimeSnapshot } from '../shared/types'
import { TaskLedger } from '../core/services/task-ledger'

const temporaryDirectories: string[] = []

async function ledgerPath(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'agent-console-task-ledger-'))
  temporaryDirectories.push(directory)
  return path.join(directory, 'task-ledger.sqlite')
}

function runtimeAgent(status: AgentStatus = 'running'): RuntimeAgent {
  return {
    id: 'agent-alpha',
    projectId: 'product',
    name: 'Product Agent',
    emoji: '◆',
    color: '#55a6ff',
    kind: 'codex',
    terminalTitle: 'Secret terminal title',
    terminalApp: 'auto',
    tmuxSession: 'private-session',
    command: 'codex --token super-secret',
    cwd: '/home/user/private-project',
    note: 'private note',
    goal: 'private goal',
    matchPattern: 'secret-pattern',
    logPath: '/home/user/private.log',
    autoStart: true,
    order: 0,
    pid: 4_212,
    statusOverride: null,
    cpu: 3.4,
    memory: 1.2,
    runtimeSeconds: 90,
    status,
    lastUpdated: '2026-08-06T20:00:00.000Z',
    lastOutput: 'Reasoning about /home/user/private-project with super-secret',
    processName: 'codex',
    processState: 'S+',
    terminalOpen: true,
    aiSession: null,
    aiSessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  }
}

function snapshot(status: AgentStatus = 'running', capturedAt = '2026-08-06T20:00:00.000Z'): RuntimeSnapshot {
  return {
    capturedAt,
    agents: [runtimeAgent(status)],
    discovered: [],
    capabilities: {
      platform: 'linux', terminals: [], tmux: true, wmctrl: false,
      xdotool: false, docker: false, homeDirectory: '/home/user',
    },
    scanError: null,
  }
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('TaskLedger v3', () => {
  it('keeps a stable task UUID across Core restarts without persisting private runtime fields', async () => {
    const databasePath = await ledgerPath()
    const first = new TaskLedger(databasePath)
    expect(first.storageSettings()).toEqual({
      foreignKeys: true,
      journalMode: 'wal',
      synchronous: 2,
      schemaVersion: 3,
    })
    const initial = first.updateFromSnapshot(snapshot())
    expect(initial.tasks).toHaveLength(1)
    expect(initial.tasks[0]).toMatchObject({
      agentId: 'agent-alpha', adapter: 'process-monitor', status: 'running', active: true, version: 1,
    })
    expect(initial.tasks[0].id).not.toBe('agent-alpha')
    const taskId = initial.tasks[0].id
    expect(first.getSessionRecoveryBinding('agent-alpha')).toEqual({
      agentId: 'agent-alpha',
      provider: 'codex',
      sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      observedAt: '2026-08-06T20:00:00.000Z',
    })
    first.close()

    const second = new TaskLedger(databasePath)
    second.updateFromSnapshot(snapshot('running', '2026-08-06T20:00:05.000Z'))
    expect(second.getActiveTaskForAgent('agent-alpha')?.id).toBe(taskId)
    expect(second.getSessionRecoveryBinding('agent-alpha')?.sessionId)
      .toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    second.close()

    const databaseText = (await readFile(databasePath)).toString('utf8')
    for (const secret of ['/home/user/private-project', 'super-secret', 'Reasoning about', 'private-session']) {
      expect(databaseText).not.toContain(secret)
    }
  })

  it('rotates the remote event stream once when completion semantics are upgraded', async () => {
    const databasePath = await ledgerPath()
    const seeded = new TaskLedger(databasePath)
    const originalStream = seeded.streamId()
    seeded.close()

    const legacy = new DatabaseSync(databasePath)
    legacy.prepare(
      "DELETE FROM schema_meta WHERE key = 'remote_completion_semantics_version'",
    ).run()
    legacy.close()

    const upgraded = new TaskLedger(databasePath)
    const upgradedStream = upgraded.streamId()
    expect(upgradedStream).not.toBe(originalStream)
    upgraded.close()

    const reopened = new TaskLedger(databasePath)
    expect(reopened.streamId()).toBe(upgradedStream)
    expect(reopened.storageSettings().schemaVersion).toBe(3)
    reopened.close()
  })

  it('keeps an interactive CLI actionable after a turn completes and preserves the event cursor', async () => {
    const databasePath = await ledgerPath()
    const ledger = new TaskLedger(databasePath)
    const first = ledger.updateFromSnapshot(snapshot('running', '2026-08-06T20:00:00.000Z')).tasks[0]
    ledger.updateFromSnapshot(snapshot('waiting', '2026-08-06T20:00:01.000Z'))
    const completed = ledger.updateFromSnapshot(snapshot('finished', '2026-08-06T20:00:02.000Z'))
      .tasks.find((task) => task.active)!
    expect(completed).toMatchObject({ id: first.id, status: 'completed', active: true })
    const current = ledger.updateFromSnapshot(snapshot('running', '2026-08-06T20:00:03.000Z'))
      .tasks.find((task) => task.active)!

    expect(current.id).toBe(first.id)
    expect(ledger.listTasks('agent-alpha')).toHaveLength(1)
    expect(ledger.listTasks('agent-alpha').filter((task) => task.active)).toHaveLength(1)
    const replay = ledger.events(0, 100)
    expect(replay.resetRequired).toBe(false)
    expect(replay.events.map((event) => event.seq)).toEqual([1, 2, 3, 4])
    const streamId = replay.streamId
    ledger.close()

    const reopened = new TaskLedger(databasePath)
    expect(reopened.latestEventSeq()).toBe(4)
    expect(reopened.streamId()).toBe(streamId)
    reopened.close()
  })

  it('accepts stale status versions for a revalidated terminal message without resurrecting retired tasks', async () => {
    const databasePath = await ledgerPath()
    const ledger = new TaskLedger(databasePath)
    const task = ledger.createTask({
      agentId: 'agent-alpha', adapter: 'tmux-compatibility', status: 'running', summary: 'Agent is running.',
    }).task
    ledger.transitionTask({
      taskId: task.id,
      status: 'completed',
      summary: 'The previous turn completed.',
      active: true,
    })
    const claim = ledger.claimRemoteRequest({
      requestId: 'drift-request',
      operation: 'task.message',
      taskId: task.id,
      expectedTaskVersion: task.version,
      actorUserId: 'user-1',
      actorDeviceId: 'device-1',
      requestHash: TaskLedger.requestHash({ message: 'continue' }),
      issuedAt: new Date(Date.now() - 1_000).toISOString(),
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      allowTaskVersionDrift: true,
    })
    expect(claim).toMatchObject({ kind: 'claimed', task: { version: 2, active: true } })
    const completed = ledger.completeRemoteRequest({
      requestId: 'drift-request',
      ok: true,
      action: 'message_sent',
      message: 'Message accepted.',
      outcome: 'completed',
      nextStatus: 'running',
      active: true,
      allowTaskVersionDrift: true,
    })
    expect(completed.task).toMatchObject({ status: 'running', active: true, version: 3 })

    expect(ledger.claimRemoteRequest({
      requestId: 'drift-retired',
      operation: 'task.message',
      taskId: task.id,
      expectedTaskVersion: completed.task.version,
      actorUserId: 'user-1',
      actorDeviceId: 'device-1',
      requestHash: TaskLedger.requestHash({ message: 'one final message' }),
      issuedAt: new Date(Date.now() - 1_000).toISOString(),
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      allowTaskVersionDrift: true,
    }).kind).toBe('claimed')
    const retired = ledger.transitionTask({
      taskId: task.id,
      status: 'interrupted',
      summary: 'The interactive process exited.',
      active: false,
    }).task
    const afterExit = ledger.completeRemoteRequest({
      requestId: 'drift-retired',
      ok: true,
      action: 'message_sent',
      message: 'Message bytes were accepted before exit.',
      outcome: 'completed',
      nextStatus: 'running',
      active: true,
      allowTaskVersionDrift: true,
    })
    expect(afterExit.task).toEqual(retired)
    expect(ledger.getTask(task.id)).toMatchObject({ status: 'interrupted', active: false, version: 4 })
    ledger.close()
  })

  it('migrates a v1 Agent snapshot without deleting legacy rows', async () => {
    const databasePath = await ledgerPath()
    const legacy = new DatabaseSync(databasePath)
    legacy.exec(`
      CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
      INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1');
      CREATE TABLE tasks (
        task_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL,
        display_name TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, summary TEXT NOT NULL,
        present INTEGER NOT NULL, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL,
        source_captured_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO tasks VALUES (
        'agent-old', 'agent-old', 'project-old', 'Old Agent', 'codex', 'running',
        'Old Agent is running.', 1, '2026-08-01T00:00:00.000Z',
        '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z'
      );
    `)
    legacy.close()

    const migrated = new TaskLedger(databasePath)
    expect(migrated.storageSettings().schemaVersion).toBe(3)
    expect(migrated.listObservations()).toContainEqual(expect.objectContaining({
      agentId: 'agent-old', displayName: 'Old Agent', present: true,
    }))
    migrated.close()

    const inspected = new DatabaseSync(databasePath, { readOnly: true })
    expect(inspected.prepare('SELECT COUNT(*) AS count FROM tasks').get()).toEqual({ count: 1 })
    inspected.close()
  })

  it('migrates an installed v2 ledger and creates private recovery binding storage', async () => {
    const databasePath = await ledgerPath()
    const seeded = new TaskLedger(databasePath)
    seeded.close()
    const v2 = new DatabaseSync(databasePath)
    v2.exec(`
      DROP TABLE session_recovery_bindings;
      UPDATE schema_meta SET value = '2' WHERE key = 'schema_version';
    `)
    v2.close()

    const migrated = new TaskLedger(databasePath)
    expect(migrated.storageSettings().schemaVersion).toBe(3)
    migrated.updateFromSnapshot(snapshot())
    expect(migrated.getSessionRecoveryBinding('agent-alpha')?.provider).toBe('codex')
    migrated.close()
  })

  it('claims before effects, returns durable duplicates and turns crash leftovers into unknown', async () => {
    const databasePath = await ledgerPath()
    const first = new TaskLedger(databasePath)
    const task = first.createTask({
      agentId: 'agent-alpha', adapter: 'tmux-compatibility', status: 'running', summary: 'Agent is running.',
    }).task
    const secretBody = { message: 'do not persist this secret message' }
    const requestHash = TaskLedger.requestHash(secretBody)
    const issuedAt = new Date(Date.now() - 1_000).toISOString()
    const expiresAt = new Date(Date.now() + 30_000).toISOString()
    const base = {
      operation: 'task.message', taskId: task.id, expectedTaskVersion: task.version,
      actorUserId: 'user-1', actorDeviceId: 'device-1', requestHash,
      issuedAt, expiresAt,
    }
    expect(first.claimRemoteRequest({ ...base, requestId: 'request-1' }).kind).toBe('claimed')
    const completed = first.completeRemoteRequest({
      requestId: 'request-1', ok: true, action: 'message_sent', message: 'Message accepted.',
      outcome: 'completed', nextStatus: 'running', active: true,
      summary: 'Agent received a remote message.', eventType: 'task.message_received',
    })
    expect(completed.response).toMatchObject({ duplicate: false, taskVersion: 2 })
    expect(first.claimRemoteRequest({ ...base, requestId: 'request-1' })).toMatchObject({
      kind: 'duplicate', response: { duplicate: true, taskVersion: 2 },
    })
    expect(() => first.claimRemoteRequest({
      ...base, requestId: 'request-1', requestHash: TaskLedger.requestHash({ message: 'different' }),
    })).toThrow('different request content')

    expect(first.claimRemoteRequest({
      ...base, requestId: 'request-crash', expectedTaskVersion: 2,
    }).kind).toBe('claimed')
    first.close()

    const reopened = new TaskLedger(databasePath)
    expect(reopened.claimRemoteRequest({
      ...base, requestId: 'request-crash', expectedTaskVersion: 2,
    }).kind).toBe('unknown')
    reopened.close()
    expect((await readFile(databasePath)).toString('utf8')).not.toContain(secretBody.message)
  })

  it('prunes expired inner request receipts before admitting new IDs', async () => {
    const databasePath = await ledgerPath()
    const ledger = new TaskLedger(databasePath)
    const task = ledger.createTask({
      agentId: 'agent-alpha', adapter: 'tmux-compatibility', status: 'running', summary: 'Agent is running.',
    }).task
    const base = {
      operation: 'task.message',
      taskId: task.id,
      expectedTaskVersion: task.version,
      actorUserId: 'user-1',
      actorDeviceId: 'device-1',
      requestHash: TaskLedger.requestHash({ message: 'redacted' }),
      issuedAt: new Date(Date.now() - 2_000).toISOString(),
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
    }
    expect(ledger.claimRemoteRequest({ ...base, requestId: 'expired-id' }).kind).toBe('claimed')
    const live = {
      ...base,
      requestId: 'live-id',
      issuedAt: new Date(Date.now() - 1_000).toISOString(),
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
    }
    expect(ledger.claimRemoteRequest(live).kind).toBe('claimed')
    // The expired ID was removed, so it is no longer an in-progress replay.
    expect(ledger.claimRemoteRequest({
      ...base,
      requestId: 'expired-id',
      issuedAt: live.issuedAt,
      expiresAt: live.expiresAt,
    }).kind).toBe('claimed')
    ledger.close()
  })
})
