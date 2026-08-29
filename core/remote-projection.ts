import type { ConsoleState, RuntimeAgent, RuntimeSnapshot } from '../shared/types'
import type {
  RemoteAgentDetail,
  RemoteAgentStatus,
  RemoteAgentKind,
  RemoteAgentView,
  RemoteApprovalView,
  RemoteCapabilities,
  RemoteDashboard,
  RemoteEventCursor,
  RemoteTaskView,
} from '../shared/remote-protocol'
import type { PersistedApproval, PersistedTask } from './services/task-ledger'

export type RemoteCapabilityResolver = (
  agent: RuntimeAgent,
  task: PersistedTask | null,
) => RemoteCapabilities

function cleanDisplay(value: string, fallback: string, max: number): string {
  const clean = value
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return (clean || fallback).slice(0, max)
}

export function remoteTaskView(task: PersistedTask): RemoteTaskView {
  return {
    id: task.id,
    agentId: task.agentId,
    adapter: task.adapter,
    status: task.status,
    summary: task.summary,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    version: task.version,
    active: task.active,
  }
}

function remoteAgentStatus(agent: RuntimeAgent, task: PersistedTask | null): RemoteAgentStatus {
  if (task?.status === 'needs_input' || task?.status === 'needs_approval') return 'needs_attention'
  if (task?.status === 'failed' || agent.status === 'error') return 'problem'
  if (task?.status === 'completed' || agent.status === 'finished') return 'completed'
  if (!task?.active && ['offline', 'stopped'].includes(agent.status)) return 'offline'
  return 'working'
}

function runtimeCreatedAt(agent: RuntimeAgent): string | null {
  if (agent.aiSession?.createdAt) return agent.aiSession.createdAt
  if (!agent.pid || agent.runtimeSeconds <= 0) return null
  const capturedAt = Date.parse(agent.lastUpdated)
  return Number.isFinite(capturedAt)
    ? new Date(capturedAt - agent.runtimeSeconds * 1_000).toISOString()
    : null
}

function detectedPid(agent: RuntimeAgent): number | null {
  const candidate = Object.hasOwn(agent, 'detectedPid') ? agent.detectedPid : agent.pid
  return Number.isSafeInteger(candidate) && Number(candidate) > 1 ? Number(candidate) : null
}

function providerSessionId(agent: RuntimeAgent): string {
  if (agent.kind !== 'codex' && agent.kind !== 'claude' && agent.kind !== 'antigravity') return ''
  const candidate = agent.aiSessionId || agent.recoverySessionId || ''
  return /^[a-f0-9-]{16,64}$/i.test(candidate) ? candidate.toLowerCase() : ''
}

function tmuxSessionName(agent: RuntimeAgent): string {
  const candidate = agent.tmuxSession.trim()
  return /^[a-zA-Z0-9_.-]{1,80}$/.test(candidate) ? candidate : ''
}

function agentView(
  agent: RuntimeAgent,
  task: PersistedTask | null,
  capabilities: RemoteCapabilityResolver,
): RemoteAgentView {
  return {
    id: agent.id,
    projectId: agent.projectId,
    order: agent.order,
    name: cleanDisplay(agent.name, 'Agent', 100),
    displayName: cleanDisplay(agent.terminalTitle, agent.name, 120),
    kind: remoteAgentKind(agent.kind),
    cli: remoteAgentCli(agent),
    emoji: cleanDisplay(agent.emoji, '●', 12),
    color: /^#[a-f0-9]{6}$/i.test(agent.color) ? agent.color : '#8b98a9',
    status: remoteAgentStatus(agent, task),
    pid: detectedPid(agent),
    sessionId: providerSessionId(agent),
    tmuxSession: tmuxSessionName(agent),
    updatedAt: agent.lastUpdated,
    createdAt: runtimeCreatedAt(agent),
    workingDirectory: cleanDisplay(agent.aiSession?.workingDirectory || agent.cwd, '', 500),
    goal: cleanDisplay(agent.aiSession?.goal || agent.goal, '', 500),
    note: cleanDisplay(agent.note, '', 1_000),
    firstPrompt: cleanDisplay(agent.aiSession?.firstPrompt ?? '', '', 200),
    latestPrompt: cleanDisplay(agent.aiSession?.latestPrompt ?? '', '', 200),
    lastCompletedResponse: cleanDisplay(agent.aiSession?.lastCompletedResponse ?? '', '', 300),
    task: task ? remoteTaskView(task) : null,
    capabilities: capabilities(agent, task),
  }
}

function remoteAgentCli(agent: RuntimeAgent): RemoteAgentView['cli'] {
  if (agent.kind === 'codex' || agent.kind === 'claude') return agent.kind
  if (agent.kind !== 'antigravity') return 'other'
  const executable = (agent.command.trim() || agent.processName.trim())
    .split(/\s+/, 1)[0]?.split('/').at(-1)?.toLowerCase()
  return executable === 'gemini' ? 'gemini' : 'antigravity'
}

function remoteAgentKind(kind: RuntimeAgent['kind']): RemoteAgentKind {
  if (kind === 'codex' || kind === 'claude' || kind === 'antigravity') return kind
  return 'other'
}

export function createRemoteDashboard(
  snapshot: RuntimeSnapshot,
  state: ConsoleState,
  tasks: PersistedTask[],
  cursor: RemoteEventCursor,
  capabilities: RemoteCapabilityResolver,
): RemoteDashboard {
  const activeByAgent = new Map(
    tasks.filter((task) => task.active).map((task) => [task.agentId, task]),
  )
  return {
    capturedAt: snapshot.capturedAt,
    groups: state.groups
      .map((group) => ({ id: group.id, name: cleanDisplay(group.name, 'Category', 100), order: group.order }))
      .sort((left, right) => left.order - right.order),
    projects: state.projects
      .map((project) => ({
        id: project.id,
        groupId: project.groupId,
        name: cleanDisplay(project.name, 'Project', 100),
        emoji: cleanDisplay(project.emoji, '◆', 12),
        color: /^#[a-f0-9]{6}$/i.test(project.color) ? project.color : '#8b98a9',
        order: project.order,
      }))
      .sort((left, right) => left.order - right.order),
    agents: snapshot.agents.map((agent) => agentView(
      agent,
      activeByAgent.get(agent.id) ?? null,
      capabilities,
    )),
    cursor,
  }
}

export function createRemoteAgentDetail(
  snapshot: RuntimeSnapshot,
  tasks: PersistedTask[],
  approvals: PersistedApproval[],
  cursor: RemoteEventCursor,
  capabilities: RemoteCapabilityResolver,
  agentId: string,
): RemoteAgentDetail | null {
  const agent = snapshot.agents.find((item) => item.id === agentId)
  if (!agent) return null
  const task = tasks.find((item) => item.agentId === agentId && item.active) ?? null
  return {
    agent: agentView(agent, task, capabilities),
    approvals: task
      ? approvals.filter((approval) => approval.taskId === task.id).map(remoteApprovalView)
      : [],
    cursor,
  }
}

export function remoteApprovalView(approval: PersistedApproval): RemoteApprovalView {
  return {
    id: approval.id,
    taskId: approval.taskId,
    status: approval.status,
    promptSummary: approval.promptSummary,
    decisionSummary: approval.decisionSummary,
    createdAt: approval.createdAt,
    updatedAt: approval.updatedAt,
    expiresAt: approval.expiresAt,
  }
}
