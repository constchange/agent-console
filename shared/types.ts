export type AgentStatus =
  | 'thinking'
  | 'running'
  | 'waiting'
  | 'idle'
  | 'finished'
  | 'error'
  | 'stopped'
  | 'offline'

import type {
  RemoteAgentPermissionInput,
  RemoteCompletePasswordRecoveryInput,
  RemotePairingDecisionInput,
  RemoteRemoveWorkstationInput,
  RemoteSettingsState,
  RemoteSignInInput,
  RemoteSignUpInput,
} from './remote-settings'
import type { UiLanguage } from './locales'

export type AgentKind =
  | 'codex'
  | 'claude'
  | 'antigravity'
  | 'terminal'
  | 'backend'
  | 'worker'
  | 'python'
  | 'node'
  | 'docker'
  | 'tmux'
  | 'process'

export const AI_CLI_KINDS = ['codex', 'claude', 'antigravity'] as const
export type AiCliKind = typeof AI_CLI_KINDS[number]

export const CREATABLE_AI_CLIS = ['codex', 'claude', 'gemini', 'antigravity'] as const
export type CreatableAiCli = typeof CREATABLE_AI_CLIS[number]

export function isAiCliKind(kind: AgentKind | null | undefined): kind is AiCliKind {
  return kind === 'codex' || kind === 'claude' || kind === 'antigravity'
}

export type TerminalApp =
  | 'auto'
  | 'ghostty'
  | 'gnome-terminal'
  | 'kitty'
  | 'konsole'
  | 'xfce4-terminal'
  | 'x-terminal-emulator'

export const THEME_IDS = [
  'navy-gold',
  'song-porcelain',
  'kyoto-washi',
  'bauhaus',
  'swiss-modern',
  'art-deco',
  'nordic-fjord',
  'mediterranean',
  'sahara',
  'sakura',
  'persian-night',
  'solarpunk',
  'cyber-tokyo',
  'arctic',
  'carnival',
  'forest-studio',
  'vscode-dark',
  'vscode-light',
  'monochrome',
] as const

export type ThemeId = typeof THEME_IDS[number]

export interface ProjectGroup {
  id: string
  name: string
  collapsed: boolean
  order: number
}

export interface Project {
  id: string
  groupId: string
  name: string
  emoji: string
  color: string
  collapsed: boolean
  order: number
}

export interface AgentConfig {
  id: string
  projectId: string
  name: string
  emoji: string
  color: string
  kind: AgentKind
  terminalTitle: string
  terminalApp: TerminalApp
  tmuxSession: string
  command: string
  cwd: string
  note: string
  goal: string
  matchPattern: string
  logPath: string
  autoStart: boolean
  order: number
  pid?: number | null
  statusOverride?: AgentStatus | null
}

/**
 * The deliberately small create surface shared by desktop and Mobile Remote.
 * Core derives the executable, process matching fields, colour, title and ID;
 * clients cannot use Agent creation as an arbitrary command launcher.
 */
export interface CreateAgentInput {
  projectId: string
  name: string
  cli: CreatableAiCli
  /** Empty asks Core to allocate a unique tmux session name. */
  tmuxSession: string
  /** Empty selects the Mint user's home directory. */
  cwd: string
  goal: string
  note: string
  /** Optional provider-owned conversation identifier to resume immediately. */
  recoverySessionId?: string
  autoStart: boolean
}

export interface ConsoleSettings {
  language: UiLanguage
  defaultTerminal: TerminalApp
  scanIntervalMs: number
  compactMode: boolean
  fontSizePx: number
  theme: ThemeId
}

export interface ConsoleState {
  version: 1
  groups: ProjectGroup[]
  projects: Project[]
  agents: AgentConfig[]
  settings: ConsoleSettings
}

export interface ProcessInfo {
  pid: number
  ppid: number
  cpu: number
  memory: number
  runtimeSeconds: number
  processState: string
  tty: string
  command: string
  args: string
  cwd: string
  kind: AgentKind | null
}

export interface AiSessionSummary {
  createdAt: string | null
  /** Provider-recorded working directory, when the session history exposes it. */
  workingDirectory?: string
  firstPrompt: string
  latestPrompt: string
  lastCompletedResponse: string
  goal: string
}

/** @deprecated Use AiSessionSummary for provider-neutral runtime UI data. */
export type CodexSessionSummary = AiSessionSummary

export interface TmuxPaneInfo {
  session: string
  window: string
  paneId: string
  panePid: number
  currentCommand: string
  cwd: string
  active: boolean
  dead: boolean
  activityAt: number
  lastOutput: string
}

export interface RuntimeAgent extends AgentConfig {
  /** PID proven by the current process scan; null when only a stale configured PID remains. */
  detectedPid?: number | null
  pid: number | null
  cpu: number
  memory: number
  runtimeSeconds: number
  status: AgentStatus
  lastUpdated: string
  lastOutput: string
  processName: string
  processState: string
  terminalOpen: boolean
  aiSession: AiSessionSummary | null
  /**
   * Provider-owned durable conversation identifier proven in the current
   * live scan. The authenticated mobile projection exposes only its bounded,
   * read-only value to devices with View permission for this Agent.
   */
  aiSessionId?: string | null
  /** Last exact provider conversation identifier stored in the private recovery ledger. */
  recoverySessionId?: string | null
}

export type AgentWindowPresentation = 'default' | 'centered'

export interface DiscoveredItem {
  id: string
  name: string
  suggestedName: string
  emoji: string
  color: string
  kind: AgentKind
  pid: number | null
  ppid: number | null
  cpu: number
  memory: number
  runtimeSeconds: number
  command: string
  args: string
  cwd: string
  tmuxSession: string
  terminalTitle: string
  lastOutput: string
  status: AgentStatus
  keywords: string[]
}

export interface SystemCapabilities {
  platform: string
  terminals: TerminalApp[]
  tmux: boolean
  wmctrl: boolean
  xdotool: boolean
  docker: boolean
  homeDirectory: string
}

export interface RuntimeSnapshot {
  capturedAt: string
  agents: RuntimeAgent[]
  discovered: DiscoveredItem[]
  capabilities: SystemCapabilities
  scanError: string | null
}

export type UpdatePhase =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'error'

export type InstallationKind =
  | 'appimage'
  | 'deb'
  | 'rpm'
  | 'pacman'
  | 'development'
  | 'unknown'

export interface UpdateProgress {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
}

export interface UpdateState {
  phase: UpdatePhase
  currentVersion: string
  availableVersion: string | null
  releaseName: string | null
  releaseNotes: string | null
  releaseDate: string | null
  progress: UpdateProgress | null
  lastCheckedAt: string | null
  message: string
  installationKind: InstallationKind
  canCheck: boolean
  canDownload: boolean
  canInstall: boolean
}

export interface BootstrapData {
  state: ConsoleState
  stateRevision: string
  snapshot: RuntimeSnapshot
  appVersion: string
  updateState: UpdateState
  stateNotice: string | null
  core: CoreHealth
}

export interface ActionResult {
  ok: boolean
  action: string
  message: string
}

export type CoreConnectionPhase = 'starting' | 'connected' | 'reconnecting' | 'offline' | 'incompatible'

export interface CoreHealth {
  appVersion: string
  protocolVersion: number
  startedAt: string
  pid: number
  transport: 'unix'
  stateRevision: string
  structuredCodex: 'deferred' | 'unavailable'
  tcpListening: false
}

export interface CoreConnectionState {
  phase: CoreConnectionPhase
  message: string
  coreVersion: string | null
  protocolVersion: number | null
}

export type CoreTaskStatus =
  | 'starting'
  | 'running'
  | 'needs_input'
  | 'needs_approval'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'recovering'
  | 'unknown'

export interface CoreTaskRecord {
  id: string
  agentId: string
  adapter: 'codex-structured' | 'tmux-compatibility' | 'process-monitor'
  status: CoreTaskStatus
  summary: string
  createdAt: string
  updatedAt: string
  version: number
  active: boolean
}

export interface AgentConsoleApi {
  getBootstrap: () => Promise<BootstrapData>
  saveState: (state: ConsoleState) => Promise<ConsoleState>
  createAgent: (input: CreateAgentInput) => Promise<import('./core-protocol').CoreCreatedAgent>
  stateBarrier: () => Promise<number>
  refresh: () => Promise<RuntimeSnapshot>
  focusDiscoveredProcess: (discoveredId: string) => Promise<ActionResult>
  setZoomFactor: (factor: number) => Promise<void>
  openAgent: (agentId: string, presentation?: AgentWindowPresentation) => Promise<ActionResult>
  closeAgentTerminal: (agentId: string) => Promise<ActionResult>
  restoreProject: (projectId: string) => Promise<ActionResult[]>
  onSnapshot: (callback: (snapshot: RuntimeSnapshot) => void) => () => void
  onStateChanged: (callback: (state: ConsoleState) => void) => () => void
  getUpdateState: () => Promise<UpdateState>
  checkForUpdates: () => Promise<UpdateState>
  downloadUpdate: () => Promise<UpdateState>
  installUpdate: () => Promise<ActionResult>
  openReleasesPage: () => Promise<void>
  onUpdateState: (callback: (state: UpdateState) => void) => () => void
  getCoreHealth: () => Promise<CoreHealth>
  acknowledgeCoreState: (stateRevision: string) => Promise<void>
  onCoreConnection: (callback: (state: CoreConnectionState) => void) => () => void
  getRemoteSettings: () => Promise<RemoteSettingsState>
  remoteSignUp: (input: RemoteSignUpInput) => Promise<RemoteSettingsState>
  remoteSignIn: (input: RemoteSignInInput) => Promise<RemoteSettingsState>
  remoteSignOut: () => Promise<RemoteSettingsState>
  remoteResendVerification: () => Promise<RemoteSettingsState>
  remoteRequestPasswordReset: (email: string) => Promise<RemoteSettingsState>
  remoteCompletePasswordRecovery: (input: RemoteCompletePasswordRecoveryInput) => Promise<RemoteSettingsState>
  remoteEnable: () => Promise<RemoteSettingsState>
  remoteDisable: () => Promise<RemoteSettingsState>
  remoteBeginPairing: () => Promise<RemoteSettingsState>
  remoteCopyPairingContent: (pairingId: string) => Promise<{ copied: true }>
  remoteCancelPairing: (pairingId: string) => Promise<RemoteSettingsState>
  remoteDecidePairing: (input: RemotePairingDecisionInput) => Promise<RemoteSettingsState>
  remoteRevokeDevice: (deviceId: string) => Promise<RemoteSettingsState>
  remoteRetryDeviceSync: (deviceId: string) => Promise<RemoteSettingsState>
  remoteUpdateAgentPermission: (input: RemoteAgentPermissionInput) => Promise<RemoteSettingsState>
  remoteRenameWorkstation: (displayName: string) => Promise<RemoteSettingsState>
  remoteRunDoctor: () => Promise<RemoteSettingsState>
  remoteRemoveWorkstation: (input: RemoteRemoveWorkstationInput) => Promise<RemoteSettingsState>
  onRemoteSettings: (callback: (state: RemoteSettingsState) => void) => () => void
}
