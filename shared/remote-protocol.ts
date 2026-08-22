/**
 * Types that may cross the authenticated Gateway boundary.
 *
 * Keep this module independent from the desktop/runtime types. Only fields
 * explicitly reviewed below may cross the boundary. Terminal frames are
 * bounded and authenticated: verified tmux panes expose scrollback, while a
 * verified direct X11 CLI exposes only a bounded status/session summary.
 * A process PID and provider session identifier are read-only display fields
 * available only after per-Agent View authorization; neither grants control.
 */

export type RemoteTaskAdapter = 'codex-structured' | 'tmux-compatibility' | 'process-monitor'

export type RemoteTaskStatus =
  | 'starting'
  | 'running'
  | 'needs_input'
  | 'needs_approval'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'recovering'
  | 'unknown'

export type RemoteAgentStatus = 'working' | 'needs_attention' | 'problem' | 'completed' | 'offline'

export type RemoteAgentKind = 'codex' | 'claude' | 'antigravity' | 'other'

export type RemoteApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired'

export interface RemoteCapabilities {
  view: boolean
  viewEvents: boolean
  terminal: boolean
  recover: boolean
  message: boolean
  approve: boolean
  interrupt: boolean
}

export interface RemoteTaskView {
  id: string
  agentId: string
  adapter: RemoteTaskAdapter
  status: RemoteTaskStatus
  summary: string
  createdAt: string
  updatedAt: string
  version: number
  active: boolean
}

export interface RemoteAgentView {
  id: string
  projectId: string
  order: number
  name: string
  kind: RemoteAgentKind
  emoji: string
  color: string
  status: RemoteAgentStatus
  pid: number | null
  sessionId: string
  updatedAt: string
  createdAt: string | null
  workingDirectory: string
  goal: string
  note: string
  firstPrompt: string
  latestPrompt: string
  lastCompletedResponse: string
  task: RemoteTaskView | null
  capabilities: RemoteCapabilities
}

export interface RemoteProjectGroupView {
  id: string
  name: string
  order: number
}

export interface RemoteProjectView {
  id: string
  groupId: string
  name: string
  emoji: string
  color: string
  order: number
}

export interface RemoteApprovalView {
  id: string
  taskId: string
  status: RemoteApprovalStatus
  promptSummary: string
  decisionSummary: string
  createdAt: string
  updatedAt: string
  expiresAt: string
}

export interface RemoteEvent {
  seq: number
  taskId: string | null
  taskVersion: number | null
  type: string
  status: string
  summary: string
  createdAt: string
}

export interface RemoteEventCursor {
  streamId: string
  oldestAvailableSeq: number
  latestSeq: number
}

export interface RemoteDashboard {
  capturedAt: string
  groups: RemoteProjectGroupView[]
  projects: RemoteProjectView[]
  agents: RemoteAgentView[]
  cursor: RemoteEventCursor
}

export interface RemoteAgentDetail {
  agent: RemoteAgentView
  approvals: RemoteApprovalView[]
  cursor: RemoteEventCursor
}

export interface RemoteAgentRecoveryResult {
  ok: boolean
  action: string
  message: string
}

export interface RemoteTerminalFrame {
  agentId: string
  taskId: string
  capturedAt: string
  sequence: number
  columns: number
  rows: number
  content: string
}

export type RemoteHistoryProvider = 'codex' | 'claude' | 'antigravity'
export type RemoteHistoryRole = 'user' | 'assistant'

export interface RemoteHistoryEntry {
  id: string
  role: RemoteHistoryRole
  text: string
  timestamp: string | null
  truncated: boolean
}

/**
 * One bounded, reverse-cursor page from a provider transcript. `nextBefore`
 * is a byte cursor into a Core-approved file, never a client-provided path.
 */
export interface RemoteAgentHistoryPage {
  agentId: string
  provider: RemoteHistoryProvider
  sessionId: string
  capturedAt: string
  sourceBytes: number
  scannedBytes: number
  entries: RemoteHistoryEntry[]
  nextBefore: number | null
  hasMore: boolean
}

export interface RemoteEventsParams {
  afterSeq: number
  limit?: number
  taskId?: string
  streamId?: string
}

export interface RemoteEventsResult extends RemoteEventCursor {
  events: RemoteEvent[]
  resetRequired: boolean
}

export interface RemoteWriteEnvelope {
  requestId: string
  actor: {
    userId: string
    deviceId: string
  }
  issuedAt: string
  expiresAt: string
  taskId: string
  expectedTaskVersion: number
}

export interface RemoteTaskMessageParams extends RemoteWriteEnvelope {
  message: string
}

export type RemoteTaskInterruptParams = RemoteWriteEnvelope
export type RemoteTaskHistoryToggleParams = RemoteWriteEnvelope

export interface RemoteApprovalDecisionParams extends RemoteWriteEnvelope {
  approvalId: string
  decision: 'approve' | 'reject'
}

export type RemoteActionOutcome = 'completed' | 'failed' | 'unknown'

export interface RemoteActionResult {
  ok: boolean
  requestId: string
  taskId: string
  taskVersion: number
  action: string
  message: string
  duplicate: boolean
  outcome: RemoteActionOutcome
}

export interface RemoteHealth {
  online: true
  appVersion: string
  protocolVersion: number
  startedAt: string
}
