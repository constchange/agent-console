import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ConsoleState, RuntimeSnapshot } from '../shared/types'
import { Dashboard } from '../src/components/Dashboard'
import { Sidebar } from '../src/components/Sidebar'

const project = {
  id: 'test-project',
  groupId: 'workspace',
  name: 'Test Project',
  emoji: '◇',
  color: '#55a6ff',
  collapsed: false,
  order: 0,
}

const state: ConsoleState = {
  version: 1,
  groups: [{ id: 'workspace', name: 'Workspace', collapsed: false, order: 0 }],
  projects: [project],
  agents: [],
  settings: {
    language: 'en',
    defaultTerminal: 'auto',
    scanIntervalMs: 2_500,
    compactMode: true,
    fontSizePx: 25,
    theme: 'navy-gold',
  },
}

const snapshot: RuntimeSnapshot = {
  capturedAt: '2026-08-04T00:00:00.000Z',
  agents: [],
  discovered: [],
  capabilities: {
    platform: 'linux',
    terminals: [],
    tmux: false,
    wmctrl: false,
    xdotool: false,
    docker: false,
    homeDirectory: '/home/test',
  },
  scanError: null,
}

describe('project editing entry points', () => {
  it('keeps a named edit control in the project explorer', () => {
    const markup = renderToStaticMarkup(
      <Sidebar
        state={state}
        snapshot={snapshot}
        selectedProjectId={project.id}
        search=""
        onSearch={vi.fn()}
        onSelectProject={vi.fn()}
        onToggleGroup={vi.fn()}
        onToggleProject={vi.fn()}
        onAddGroup={vi.fn()}
        onEditGroup={vi.fn()}
        onAddProject={vi.fn()}
        onEditProject={vi.fn()}
        onAddAgent={vi.fn()}
        onEditAgent={vi.fn()}
        onOpenAgent={vi.fn()}
        onReorderGroup={vi.fn()}
        onReorderProject={vi.fn()}
        onReorderAgent={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    )

    expect(markup).toContain('aria-label="Edit Test Project"')
    expect(markup).toContain('Double-click to edit')
  })

  it('shows edit controls inside a selected project dashboard', () => {
    const markup = renderToStaticMarkup(
      <Dashboard
        state={state}
        snapshot={snapshot}
        selectedProjectId={project.id}
        search=""
        onOpenAgent={vi.fn()}
        onCloseTerminal={vi.fn()}
        onEditAgent={vi.fn()}
        onDeleteAgent={vi.fn()}
        onEditProject={vi.fn()}
        onAddAgent={vi.fn()}
        onRestoreProject={vi.fn()}
      />,
    )

    expect(markup.match(/Edit Project/g)).toHaveLength(2)
  })

  it('shows provider logos before Agent names in the project tree', () => {
    const providerState: ConsoleState = {
      ...state,
      agents: [
        { id: 'codex', projectId: project.id, name: 'Codex Agent', emoji: '', color: project.color, kind: 'codex', terminalTitle: '', terminalApp: 'auto', tmuxSession: '', command: '', cwd: '/tmp', note: '', goal: '', matchPattern: '', logPath: '', autoStart: true, order: 0, pid: 101, statusOverride: null },
        { id: 'claude', projectId: project.id, name: 'Claude Agent', emoji: '', color: project.color, kind: 'claude', terminalTitle: '', terminalApp: 'auto', tmuxSession: '', command: '', cwd: '/tmp', note: '', goal: '', matchPattern: '', logPath: '', autoStart: true, order: 1, pid: 102, statusOverride: null },
        { id: 'antigravity', projectId: project.id, name: 'Antigravity Agent', emoji: '', color: project.color, kind: 'antigravity', terminalTitle: '', terminalApp: 'auto', tmuxSession: '', command: '', cwd: '/tmp', note: '', goal: '', matchPattern: '', logPath: '', autoStart: true, order: 2, pid: 103, statusOverride: null },
        { id: 'gemini', projectId: project.id, name: 'Gemini Agent', emoji: '', color: project.color, kind: 'antigravity', terminalTitle: '', terminalApp: 'auto', tmuxSession: '', command: 'gemini', cwd: '/tmp', note: '', goal: '', matchPattern: '', logPath: '', autoStart: true, order: 3, pid: 104, statusOverride: null },
      ],
    }
    const markup = renderToStaticMarkup(
      <Sidebar
        state={providerState}
        snapshot={snapshot}
        selectedProjectId={project.id}
        search=""
        onSearch={vi.fn()}
        onSelectProject={vi.fn()}
        onToggleGroup={vi.fn()}
        onToggleProject={vi.fn()}
        onAddGroup={vi.fn()}
        onEditGroup={vi.fn()}
        onAddProject={vi.fn()}
        onEditProject={vi.fn()}
        onAddAgent={vi.fn()}
        onEditAgent={vi.fn()}
        onOpenAgent={vi.fn()}
        onReorderGroup={vi.fn()}
        onReorderProject={vi.fn()}
        onReorderAgent={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    )

    expect(markup.match(/provider-logo--tree/g)).toHaveLength(4)
    expect(markup).toContain('aria-label="OpenAI · Codex"')
    expect(markup).toContain('aria-label="Anthropic · Claude"')
    expect(markup).toContain('aria-label="Google · Antigravity CLI"')
    expect(markup).toContain('aria-label="Google · Gemini CLI"')
  })
})
