import { describe, expect, it } from 'vitest'
import type { ConsoleState, RuntimeSnapshot } from '../shared/types'
import { createRemoteDashboard } from '../core/remote-projection'

describe('remote-safe projection', () => {
  it('projects reviewed display metadata and omits commands/private process details', () => {
    const snapshot: RuntimeSnapshot = {
      capturedAt: '2026-08-06T20:00:00.000Z',
      agents: [{
        id: 'agent-1', projectId: 'project-1', name: 'Agent', emoji: '◆', color: '#55a6ff', kind: 'codex',
        terminalTitle: 'Agent terminal', terminalApp: 'auto', tmuxSession: 'codex-work', command: 'codex --secret',
        cwd: '/home/user/private', matchPattern: 'secret', logPath: '/home/user/private.log', autoStart: true,
        note: 'private note', goal: 'private manual goal',
        order: 0, pid: 9999, detectedPid: 1234, statusOverride: null, cpu: 1, memory: 2, runtimeSeconds: 3, status: 'waiting',
        lastUpdated: '2026-08-06T20:00:00.000Z', lastOutput: 'private output', processName: 'codex',
        processState: 'S+', terminalOpen: true,
        aiSession: {
          createdAt: '2026-08-06T19:00:00.000Z',
          workingDirectory: '/workspace/provider-recorded',
          goal: 'private live goal',
          firstPrompt: 'private first prompt',
          latestPrompt: 'private latest prompt',
          lastCompletedResponse: 'private completed response',
        },
        aiSessionId: null,
        recoverySessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      }],
      discovered: [],
      capabilities: { platform: 'linux', terminals: [], tmux: true, wmctrl: false, xdotool: false, docker: false, homeDirectory: '/home/user' },
      scanError: null,
    }
    const state: ConsoleState = {
      version: 1,
      groups: [{ id: 'group-1', name: 'AI products', collapsed: false, order: 0 }],
      projects: [{ id: 'project-1', groupId: 'group-1', name: 'Console', emoji: 'C', color: '#55a6ff', collapsed: false, order: 0 }],
      agents: snapshot.agents.map(({ cpu: _cpu, memory: _memory, runtimeSeconds: _runtimeSeconds, status: _status,
        lastUpdated: _lastUpdated, lastOutput: _lastOutput, processName: _processName, processState: _processState,
        terminalOpen: _terminalOpen, aiSession: _aiSession, aiSessionId: _aiSessionId, ...agent }) => agent),
      settings: { language: 'en', defaultTerminal: 'auto', scanIntervalMs: 5_000, compactMode: false, fontSizePx: 14, theme: 'vscode-dark' },
    }
    const safe = createRemoteDashboard(snapshot, state, [{
      id: 'task-1', agentId: 'agent-1', adapter: 'tmux-compatibility', status: 'needs_input',
      summary: 'Agent is waiting for input.', active: true, version: 4,
      createdAt: snapshot.capturedAt, updatedAt: snapshot.capturedAt,
    }], {
      streamId: 'stream-1', oldestAvailableSeq: 1, latestSeq: 8,
    }, () => ({ view: true, viewEvents: true, manage: true, terminal: true, recover: false, message: true, approve: false, interrupt: true }))

    expect(safe.agents[0]).toMatchObject({
      id: 'agent-1', projectId: 'project-1', name: 'Agent', displayName: 'Agent terminal', status: 'needs_attention',
      pid: 1234, sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      tmuxSession: 'codex-work',
      kind: 'codex', cli: 'codex', workingDirectory: '/workspace/provider-recorded', note: 'private note', goal: 'private live goal',
      firstPrompt: 'private first prompt', latestPrompt: 'private latest prompt',
      lastCompletedResponse: 'private completed response',
      task: { id: 'task-1', version: 4 },
    })
    expect(safe.groups).toEqual([{ id: 'group-1', name: 'AI products', order: 0 }])
    expect(safe.projects).toMatchObject([{ id: 'project-1', groupId: 'group-1', name: 'Console' }])
    const json = JSON.stringify(safe)
    for (const secret of ['command', 'logPath', 'matchPattern', 'private output', 'private manual goal']) {
      expect(json).not.toContain(secret)
    }
  })

  it('derives a mobile creation time from a live process when provider metadata is not available yet', () => {
    const capturedAt = '2026-08-06T20:00:00.000Z'
    const snapshot = {
      capturedAt,
      agents: [{
        id: 'agent-1', projectId: 'project-1', name: 'Agent', emoji: '◆', color: '#55a6ff', kind: 'codex' as const,
        terminalTitle: '', terminalApp: 'auto' as const, tmuxSession: '', command: 'codex', cwd: '/workspace/live',
        matchPattern: '', logPath: '', autoStart: true, note: '', goal: '', order: 0, pid: 1234,
        statusOverride: null, cpu: 0, memory: 0, runtimeSeconds: 600, status: 'idle' as const,
        lastUpdated: capturedAt, lastOutput: '', processName: 'codex', processState: 'S+', terminalOpen: false,
        aiSession: null, aiSessionId: null,
      }],
      discovered: [],
      capabilities: { platform: 'linux', terminals: [], tmux: false, wmctrl: false, xdotool: false, docker: false, homeDirectory: '/home/user' },
      scanError: null,
    }
    const state = {
      version: 1 as const,
      groups: [{ id: 'group-1', name: 'Group', collapsed: false, order: 0 }],
      projects: [{ id: 'project-1', groupId: 'group-1', name: 'Project', emoji: 'P', color: '#55a6ff', collapsed: false, order: 0 }],
      agents: snapshot.agents.map(({ cpu: _cpu, memory: _memory, runtimeSeconds: _runtimeSeconds, status: _status,
        lastUpdated: _lastUpdated, lastOutput: _lastOutput, processName: _processName, processState: _processState,
        terminalOpen: _terminalOpen, aiSession: _aiSession, aiSessionId: _aiSessionId, ...agent }) => agent),
      settings: { language: 'en' as const, defaultTerminal: 'auto' as const, scanIntervalMs: 5_000, compactMode: false, fontSizePx: 14, theme: 'vscode-dark' as const },
    }
    const result = createRemoteDashboard(snapshot, state, [], {
      streamId: 'stream', oldestAvailableSeq: 1, latestSeq: 0,
    }, () => ({ view: true, viewEvents: true, manage: true, terminal: false, recover: false, message: false, approve: false, interrupt: false }))

    expect(result.agents[0]).toMatchObject({
      createdAt: '2026-08-06T19:50:00.000Z',
      workingDirectory: '/workspace/live',
    })
  })
})
