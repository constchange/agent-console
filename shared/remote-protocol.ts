/**
 * Types that may cross the authenticated Gateway boundary.
 *
 * Keep this module independent from the desktop/runtime types. Only fields
 * explicitly reviewed below may cross the boundary. Terminal frames are
 * bounded and authenticated: verified tmux panes expose scrollback, while a
 * verified direct X11 CLI exposes only a bounded status/session summary.
 * A tmux session name, process PID, and provider session identifier are
 * read-only display fields available only after per-Agent View authorization;
 * none grants control. Remote actions continue to address the authorized
 * Agent ID rather than accepting a client-supplied tmux target.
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

export type RemoteCreatableAiCli = 'codex' | 'claude' | 'gemini' | 'antigravity'

export interface RemoteCreateAgentInput {
  projectId: string
  name: string
  cli: RemoteCreatableAiCli
  /** Empty asks Core to allocate a unique name. */
  tmuxSession: string
  /** Empty selects the workstation user's home directory. */
  cwd: string
  goal: string
  note: string
  /** Empty starts a new conversation; otherwise Core verifies and resumes it. */
  recoverySessionId?: string
  autoStart: boolean
}

export interface RemoteAgentCreationResult {
  agentId: string
  projectId: string
  name: string
  kind: RemoteAgentKind
  tmuxSession: string
  mobileAccessGranted: boolean
  preparation: {
    ok: boolean
    action: string
    message: string
  }
}

export interface RemoteUpdateAgentInput {
  name: string
  /** User-facing terminal/window title; this never renames the tmux session. */
  displayName: string
}

export interface RemoteAgentUpdateResult {
  agentId: string
  name: string
  displayName: string
}

export interface RemoteAgentRemovalResult {
  agentId: string
  name: string
  removed: true
  /** Removing a managed record never terminates its tmux session or CLI. */
  processPreserved: true
}

export type RemoteApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired'

export interface RemoteCapabilities {
  view: boolean
  viewEvents: boolean
  manage: boolean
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
  displayName: string
  kind: RemoteAgentKind
  cli: RemoteCreatableAiCli | 'other'
  emoji: string
  color: string
  status: RemoteAgentStatus
  pid: number | null
  sessionId: string
  tmuxSession: string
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
  /** Fresh task state attached to the frame so a terminal viewer can reveal completed-result actions without extra polling. */
  taskStatus: RemoteTaskStatus
  taskVersion: number
}

export type RemoteHistoryProvider = 'codex' | 'claude' | 'antigravity'
export type RemoteHistoryRole = 'user' | 'assistant'
export type RemoteHistoryDirection = 'backward' | 'forward'
export type RemoteHistoryFilter = 'all' | 'user'

export interface RemoteHistoryRequest {
  direction: RemoteHistoryDirection
  filter: RemoteHistoryFilter
  /** Literal, case-insensitive transcript search. Null keeps ordinary paging. */
  query: string | null
  cursor: number | null
  limit: number
}

export interface RemoteHistoryEntry {
  id: string
  role: RemoteHistoryRole
  text: string
  timestamp: string | null
  truncated: boolean
}

/**
 * One bounded page from a provider transcript. `nextCursor` moves in the
 * requested direction and is a byte offset into a Core-approved file, never a
 * client-provided path. `nextBefore` remains for older backward-only clients.
 */
export interface RemoteAgentHistoryPage {
  agentId: string
  provider: RemoteHistoryProvider
  sessionId: string
  capturedAt: string
  sourceBytes: number
  scannedBytes: number
  entries: RemoteHistoryEntry[]
  direction: RemoteHistoryDirection
  filter: RemoteHistoryFilter
  query: string | null
  nextCursor: number | null
  nextBefore: number | null
  hasMore: boolean
}

export type RemoteMessageDocumentSelector = 'latest' | `history-${number}`

/**
 * One chunk of a single Core-verified provider message. `latest` is resolved
 * once to the concrete `history-*` ID returned as `messageId`; clients use
 * that concrete ID for following chunks so a newly appended answer can never
 * splice two replies together.
 */
export interface RemoteMessageDocumentChunk {
  agentId: string
  provider: RemoteHistoryProvider
  sessionId: string
  messageId: `history-${number}`
  role: RemoteHistoryRole
  timestamp: string | null
  fingerprint: string
  cursor: number
  content: string
  nextCursor: number | null
  complete: boolean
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

export type RemoteTerminalKey = 'tab' | 'enter' | 'escape' | `ctrl:${string}`

export interface RemoteTaskKeyParams extends RemoteWriteEnvelope {
  key: RemoteTerminalKey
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
