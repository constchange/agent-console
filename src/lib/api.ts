import type {
  AgentConfig,
  AgentConsoleApi,
  AgentStatus,
  ConsoleState,
  CoreHealth,
  RuntimeAgent,
  RuntimeSnapshot,
  UpdateState,
} from '../../shared/types'
import { isAiCliKind } from '../../shared/types'
import { CORE_PROTOCOL_VERSION } from '../../shared/core-protocol'
import type { RemoteSettingsState } from '../../shared/remote-settings'
import { detectBrowserLanguage } from './i18n'

let previewState: ConsoleState = {
  version: 1,
  groups: [
    { id: 'workspace', name: 'Workspace', collapsed: false, order: 0 },
  ],
  projects: [
    { id: 'product', groupId: 'workspace', name: 'Product', emoji: '◫', color: '#55a6ff', collapsed: false, order: 0 },
    { id: 'sales', groupId: 'workspace', name: 'Sales', emoji: '↗', color: '#54c79b', collapsed: false, order: 1 },
    { id: 'management', groupId: 'workspace', name: 'Management', emoji: '◆', color: '#a478ff', collapsed: false, order: 2 },
  ],
  agents: [],
  settings: {
    language: detectBrowserLanguage(),
    defaultTerminal: 'auto',
    scanIntervalMs: 2_500,
    compactMode: true,
    fontSizePx: 25,
    theme: 'navy-gold',
  },
}

const previewStateRevision = '0'.repeat(64)

const seed = (
  id: string,
  projectId: string,
  name: string,
  _emoji: string,
  _color: string,
  kind: AgentConfig['kind'],
  order: number,
): AgentConfig => ({
  id,
  projectId,
  name,
  emoji: '',
  color: previewState.projects.find((project) => project.id === projectId)?.color ?? '#55a6ff',
  kind,
  terminalTitle: name,
  terminalApp: 'auto',
  tmuxSession: id,
  command: '',
  cwd: `/home/user/Projects/${projectId}`,
  note: order % 2 === 0 ? 'Keep changes focused and verify the result before handoff.' : '',
  goal: order % 2 === 0 ? 'Ship the current project milestone with all checks passing' : '',
  matchPattern: '',
  logPath: '',
  autoStart: true,
  order,
  pid: 2_000 + order,
  statusOverride: null,
})

previewState.agents = [
  seed('product-planner', 'product', 'Product Planner', '◇', '#55a6ff', 'codex', 0),
  seed('product-researcher', 'product', 'Product Researcher', '◇', '#55a6ff', 'claude', 1),
  seed('product-reviewer', 'product', 'Product Reviewer', '◇', '#55a6ff', 'antigravity', 2),
  seed('release-agent', 'product', 'Release Agent', '◇', '#55a6ff', 'codex', 3),
  seed('sales-assistant', 'sales', 'Sales Assistant', '↗', '#54c79b', 'claude', 0),
  seed('crm-sync', 'sales', 'CRM Sync', '◉', '#f6b94b', 'worker', 1),
  seed('operations-agent', 'management', 'Operations Agent', '◆', '#a478ff', 'antigravity', 0),
  seed('reporting-dashboard', 'management', 'Reporting Dashboard', '▰', '#f6b94b', 'backend', 1),
]

const previewStatuses: AgentStatus[] = ['thinking', 'waiting', 'running', 'finished', 'idle', 'running', 'error', 'finished']

function createPreviewUpdateState(): UpdateState {
  const previewPhase = typeof window === 'undefined'
    ? null
    : new URLSearchParams(window.location.search).get('updatePreview')

  if (previewPhase === 'available') {
    return {
      phase: 'available',
      currentVersion: '0.5.10',
      availableVersion: '0.6.4',
      releaseName: 'Agent Console v0.6.4',
      releaseNotes: '• Adds the paired Android Remote client.\n• Shows the full Category / Project / Agent tree and card details.\n• Adds verified live tmux viewing and command input.',
      releaseDate: '2026-08-13T00:00:00.000Z',
      progress: null,
      lastCheckedAt: '2026-08-05T00:00:00.000Z',
      message: 'Agent Console v0.6.4 is available.',
      installationKind: 'appimage',
      canCheck: true,
      canDownload: true,
      canInstall: false,
    }
  }

  return {
    phase: 'disabled',
    currentVersion: '0.6.4-preview',
    availableVersion: null,
    releaseName: null,
    releaseNotes: null,
    releaseDate: null,
    progress: null,
    lastCheckedAt: null,
    message: 'Update checks are available in packaged AppImage and deb builds.',
    installationKind: 'development',
    canCheck: false,
    canDownload: false,
    canInstall: false,
  }
}

const previewUpdateState = createPreviewUpdateState()

const previewCoreHealth: CoreHealth = {
    appVersion: '0.6.5-preview',
  protocolVersion: CORE_PROTOCOL_VERSION,
  startedAt: new Date().toISOString(),
  pid: 0,
  transport: 'unix',
  stateRevision: 'preview',
  structuredCodex: 'deferred',
  tcpListening: false,
}

let previewRemoteSettings: RemoteSettingsState = {
  phase: 'signed-out',
  message: 'Sign in to prepare secure mobile access to this workstation.',
  secureStorageReady: true,
  account: null,
  workstation: null,
  gateway: {
    enabled: false,
    localAddress: null,
    publicBaseUrl: null,
    gatewayPid: null,
    tunnelActive: false,
    lastReachableAt: null,
  },
  agents: [],
  devices: [],
  pairing: null,
  checks: [
    { id: 'secure-storage', label: 'Secure storage', state: 'pass', detail: 'Protected storage is available.', checkedAt: new Date().toISOString() },
    { id: 'core', label: 'Console Core', state: 'pass', detail: 'Private Unix socket connected.', checkedAt: new Date().toISOString() },
    { id: 'gateway', label: 'Local Gateway', state: 'not-run', detail: 'Remote control is off.', checkedAt: null },
    { id: 'tunnel', label: 'VPS tunnel', state: 'not-run', detail: 'Remote control is off.', checkedAt: null },
    { id: 'https', label: 'HTTPS 443', state: 'not-run', detail: 'Remote control is off.', checkedAt: null },
  ],
  capabilities: {
    canRegister: true,
    canSignIn: true,
    canEnable: false,
    canPair: false,
    canRunDoctor: false,
    canRemoveWorkstation: false,
  },
}

function runtimeAgent(agent: AgentConfig, index: number): RuntimeAgent {
  const status = previewStatuses[index % previewStatuses.length]
  const previewSessionIds = [
    '019fe14c-e23f-7000-8000-000000000601',
    '019fe14c-e23f-7000-8000-000000000602',
    '8800ced3-72c2-4078-a8af-9c124894410e',
    '019fe14c-e23f-7000-8000-000000000603',
  ]
  const sessionId = isAiCliKind(agent.kind) ? previewSessionIds[index] ?? null : null
  const output: Record<AgentStatus, string> = {
    thinking: 'Comparing priorities across the current product roadmap…',
    running: 'Listening on http://127.0.0.1:4173',
    waiting: 'Waiting for approval before applying 3 planned changes',
    idle: 'Ready for the next instruction',
    finished: 'Sales briefing exported successfully',
    error: 'Database connection refused — retrying in 10s',
    stopped: 'Process stopped',
    offline: 'No live process matched',
  }
  return {
    ...agent,
    detectedPid: agent.pid ?? null,
    pid: agent.pid ?? null,
    cpu: status === 'thinking' ? 18.4 : status === 'running' ? 4.8 : 0.2,
    memory: 1.2 + index * 0.3,
    runtimeSeconds: 1_285 + index * 8_421,
    status,
    lastUpdated: new Date().toISOString(),
    lastOutput: output[status],
    processName: agent.kind === 'codex' ? 'codex' : agent.kind === 'claude' ? 'claude' : agent.kind === 'antigravity' ? 'agy' : agent.kind === 'backend' ? 'node' : 'python3',
    processState: status === 'thinking' || status === 'running' ? 'R+' : 'S+',
    terminalOpen: index < 4,
    aiSession: isAiCliKind(agent.kind) ? {
      createdAt: new Date(Date.now() - (index + 1) * 3_600_000).toISOString(),
      firstPrompt: ['Review the product roadmap and identify the most important next step', 'Research the strongest implementation options for this feature', 'Audit the current product changes and list concrete regressions', 'Prepare a verified desktop release for installation', 'Prepare today’s sales follow-up plan', 'Summarize this week’s operational risks'][index] ?? 'Review this project',
      latestPrompt: ['Implement the selected roadmap improvements and verify the desktop build', 'Compare the latest findings and recommend one direction', 'Run the final checks and report only actionable issues', 'Build the deb package and verify its metadata and contents', 'Turn the latest customer notes into concrete follow-up actions', 'Check whether all operating tasks finished successfully'][index] ?? 'Check the latest work',
      lastCompletedResponse: ['Build verification completed and the requested updates are ready', 'The research comparison is complete with one recommended approach', 'The review completed with no blocking regressions remaining', 'The release package passed metadata and content verification', 'Sales briefing and follow-up list have been prepared', 'All checks completed; two items remain for review'][index] ?? 'Task completed',
      goal: index === 0 ? 'Complete the product roadmap and keep every validation check green' : '',
    } : null,
    aiSessionId: sessionId,
    recoverySessionId: sessionId,
  }
}

function previewSnapshot(): RuntimeSnapshot {
  return {
    capturedAt: new Date().toISOString(),
    agents: previewState.agents.map(runtimeAgent),
    discovered: [
      {
        id: 'process-4821',
        name: 'Codex · product-roadmap',
        suggestedName: 'Product Roadmap Codex',
        emoji: '◆',
        color: '#55a6ff',
        kind: 'codex',
        pid: 4_821,
        ppid: 4_799,
        cpu: 7.4,
        memory: 2.1,
        runtimeSeconds: 3_842,
        command: 'codex',
        args: 'codex --full-auto',
        cwd: '/home/user/Projects/product-roadmap',
        tmuxSession: 'product-roadmap',
        terminalTitle: '◆ Product Roadmap Codex',
        lastOutput: 'Reordering roadmap items by impact and effort…',
        status: 'thinking',
        keywords: ['product-roadmap', 'roadmap', '产品规划'],
      },
      {
        id: 'process-5932',
        name: 'Claude · customer-research',
        suggestedName: 'Claude · customer-research',
        emoji: 'C',
        color: '#d97757',
        kind: 'claude',
        pid: 5_932,
        ppid: 5_901,
        cpu: 3.8,
        memory: 1.7,
        runtimeSeconds: 2_186,
        command: 'claude',
        args: 'claude --continue',
        cwd: '/home/user/Projects/customer-research',
        tmuxSession: '',
        terminalTitle: 'C Claude · customer-research',
        lastOutput: 'Comparing the latest interview findings…',
        status: 'running',
        keywords: ['customer-research', 'interviews', '用户研究'],
      },
      {
        id: 'process-6184',
        name: 'Antigravity · release-checks',
        suggestedName: 'Antigravity · release-checks',
        emoji: 'A',
        color: '#8b5cf6',
        kind: 'antigravity',
        pid: 6_184,
        ppid: 6_101,
        cpu: 5.2,
        memory: 1.9,
        runtimeSeconds: 1_504,
        command: 'agy',
        args: 'agy --continue',
        cwd: '/home/user/Projects/release-checks',
        tmuxSession: 'release-checks',
        terminalTitle: 'A Antigravity · release-checks',
        lastOutput: 'Running the desktop release acceptance checks…',
        status: 'thinking',
        keywords: ['release-checks', 'desktop', '发布验收'],
      },
    ],
    capabilities: {
      platform: 'linux',
      terminals: ['gnome-terminal', 'kitty'],
      tmux: true,
      wmctrl: true,
      xdotool: true,
      docker: true,
      homeDirectory: '/home/user',
    },
    scanError: null,
  }
}

const previewApi: AgentConsoleApi = {
  getBootstrap: async () => ({
    state: previewState,
    stateRevision: previewStateRevision,
    snapshot: previewSnapshot(),
  appVersion: '0.6.4-preview',
    updateState: previewUpdateState,
    stateNotice: null,
    core: previewCoreHealth,
  }),
  saveState: async (state) => {
    previewState = structuredClone(state)
    return previewState
  },
  createAgent: async (input) => {
    const project = previewState.projects.find((item) => item.id === input.projectId) ?? previewState.projects[0]
    const id = `agent-preview-${Date.now()}`
    const kind: AgentConfig['kind'] = input.cli === 'codex' ? 'codex' : input.cli === 'claude' ? 'claude' : 'antigravity'
    const base = (input.name.toLocaleLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || input.cli).slice(0, 70)
    const reserved = new Set(previewState.agents.map((agent) => agent.tmuxSession).filter(Boolean))
    let tmuxSession = input.tmuxSession || base
    for (let suffix = 2; reserved.has(tmuxSession); suffix += 1) tmuxSession = `${base}-${suffix}`
    const agent: AgentConfig = {
      id,
      projectId: project.id,
      name: input.name.trim(),
      emoji: '',
      color: project.color,
      kind,
      terminalTitle: input.name.trim(),
      terminalApp: 'auto',
      tmuxSession,
      command: input.cli === 'antigravity' ? 'agy' : input.cli,
      cwd: input.cwd || '/home/user',
      goal: input.goal.trim(),
      note: input.note.trim(),
      matchPattern: '',
      logPath: '',
      autoStart: input.autoStart,
      order: previewState.agents.filter((item) => item.projectId === project.id).length,
      pid: null,
      statusOverride: null,
    }
    previewState = { ...previewState, agents: [...previewState.agents, agent] }
    return {
      agent,
      preparation: { ok: true, action: 'created', message: `${agent.name} started in tmux session ${tmuxSession}.` },
      mobileAccessGranted: true,
      state: previewState,
      stateRevision: previewStateRevision,
    }
  },
  stateBarrier: async () => 0,
  refresh: async () => previewSnapshot(),
  focusDiscoveredProcess: async () => ({ ok: true, action: 'focused', message: 'Terminal focused (preview)' }),
  setZoomFactor: async () => undefined,
  openAgent: async () => ({ ok: true, action: 'focused', message: 'Terminal focused (preview)' }),
  closeAgentTerminal: async () => ({ ok: true, action: 'closed', message: 'Terminal closed (preview)' }),
  restoreProject: async () => [{ ok: true, action: 'restored', message: 'Workspace restored (preview)' }],
  onSnapshot: () => () => undefined,
  onStateChanged: () => () => undefined,
  getUpdateState: async () => previewUpdateState,
  checkForUpdates: async () => previewUpdateState,
  downloadUpdate: async () => previewUpdateState,
  installUpdate: async () => ({ ok: false, action: 'preview', message: 'Updates are disabled in preview mode.' }),
  openReleasesPage: async () => undefined,
  onUpdateState: () => () => undefined,
  getCoreHealth: async () => previewCoreHealth,
  acknowledgeCoreState: async () => undefined,
  onCoreConnection: () => () => undefined,
  getRemoteSettings: async () => structuredClone(previewRemoteSettings),
  remoteSignUp: async (input) => {
    previewRemoteSettings = {
      ...previewRemoteSettings,
      phase: 'verification-required',
      message: 'Check your email, then return here after verification.',
      account: { userId: 'preview-user', email: input.email, nickname: input.nickname, emailVerified: false },
      capabilities: { ...previewRemoteSettings.capabilities, canRegister: false, canSignIn: false },
    }
    return structuredClone(previewRemoteSettings)
  },
  remoteSignIn: async (input) => {
    previewRemoteSettings = {
      ...previewRemoteSettings,
      phase: 'disabled',
      message: 'Signed in. Mobile Remote is off until you enable it.',
      account: { userId: 'preview-user', email: input.email, nickname: 'Preview owner', emailVerified: true },
      workstation: { workstationId: 'preview-workstation', displayName: 'Office', pendingCloudSync: false },
      capabilities: {
        canRegister: false,
        canSignIn: false,
        canEnable: true,
        canPair: false,
        canRunDoctor: true,
        canRemoveWorkstation: false,
      },
    }
    return structuredClone(previewRemoteSettings)
  },
  remoteSignOut: async () => {
    previewRemoteSettings = { ...previewRemoteSettings, phase: 'signed-out', account: null, message: 'Signed out. Existing workstation pairing remains locally protected.' }
    return structuredClone(previewRemoteSettings)
  },
  remoteResendVerification: async () => structuredClone(previewRemoteSettings),
  remoteRequestPasswordReset: async () => {
    previewRemoteSettings = {
      ...previewRemoteSettings,
      phase: 'password-recovery',
      message: 'Recovery email requested. Mobile Remote remains locked.',
      gateway: { ...previewRemoteSettings.gateway, enabled: false, gatewayPid: null, tunnelActive: false },
    }
    return structuredClone(previewRemoteSettings)
  },
  remoteCompletePasswordRecovery: async () => {
    previewRemoteSettings = { ...previewRemoteSettings, phase: 'disabled', message: 'Password updated. Mobile Remote remains off.' }
    return structuredClone(previewRemoteSettings)
  },
  remoteEnable: async () => {
    previewRemoteSettings = {
      ...previewRemoteSettings,
      phase: 'ready',
      message: 'Mobile Remote is online through HTTPS 443.',
      gateway: { enabled: true, localAddress: '127.0.0.1:43127', publicBaseUrl: 'https://remote.example.invalid', gatewayPid: 4321, tunnelActive: true, lastReachableAt: new Date().toISOString() },
      capabilities: { ...previewRemoteSettings.capabilities, canEnable: false, canPair: true },
    }
    return structuredClone(previewRemoteSettings)
  },
  remoteDisable: async () => {
    previewRemoteSettings = { ...previewRemoteSettings, phase: 'disabled', message: 'Mobile Remote is off.', gateway: { ...previewRemoteSettings.gateway, enabled: false, gatewayPid: null, tunnelActive: false }, capabilities: { ...previewRemoteSettings.capabilities, canEnable: true, canPair: false } }
    return structuredClone(previewRemoteSettings)
  },
  remoteBeginPairing: async () => structuredClone(previewRemoteSettings),
  remoteCopyPairingContent: async () => ({ copied: true }),
  remoteCancelPairing: async () => structuredClone(previewRemoteSettings),
  remoteDecidePairing: async () => structuredClone(previewRemoteSettings),
  remoteRevokeDevice: async () => structuredClone(previewRemoteSettings),
  remoteRetryDeviceSync: async () => structuredClone(previewRemoteSettings),
  remoteUpdateAgentPermission: async () => structuredClone(previewRemoteSettings),
  remoteRenameWorkstation: async (displayName) => {
    previewRemoteSettings = previewRemoteSettings.workstation
      ? { ...previewRemoteSettings, workstation: { ...previewRemoteSettings.workstation, displayName } }
      : previewRemoteSettings
    return structuredClone(previewRemoteSettings)
  },
  remoteRunDoctor: async () => structuredClone(previewRemoteSettings),
  remoteRemoveWorkstation: async () => structuredClone(previewRemoteSettings),
  onRemoteSettings: () => () => undefined,
}

export function getApi(): AgentConsoleApi {
  return window.agentConsole ?? previewApi
}
