import { execFile } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'
import type { ActionResult, AgentConfig } from '../../shared/types'
import { classifyProcess } from './classification'
import type { PersistedSessionRecoveryBinding } from './task-ledger'
import { commandExists } from './system-manager'

const execFileAsync = promisify(execFile)

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function safeTitle(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120)
}

export interface SessionManagerDependencies {
  commandExists(command: string): Promise<boolean>
  execFile(
    executable: string,
    args: string[],
    options: { timeout: number; maxBuffer?: number },
  ): Promise<{ stdout: string; stderr: string }>
  shell(): string
}

export interface EnsureTmuxSessionOptions {
  recoveryBinding?: PersistedSessionRecoveryBinding | null
  /** Re-check authorization immediately before creating a process. */
  beforeCreate?: () => void
}

const defaultDependencies: SessionManagerDependencies = {
  commandExists,
  execFile: async (executable, args, options) => {
    const result = await execFileAsync(executable, args, options)
    return { stdout: result.stdout, stderr: result.stderr }
  },
  shell: () => process.env.SHELL || '/bin/bash',
}

interface SessionInvocation {
  executable: string
  args: string[]
  label: string
  selectionRequired: boolean
}

function recoveryInvocation(binding: PersistedSessionRecoveryBinding): SessionInvocation {
  if (binding.provider === 'codex') {
    return { executable: 'codex', args: ['resume', binding.sessionId], label: 'Codex', selectionRequired: false }
  }
  if (binding.provider === 'claude') {
    return { executable: 'claude', args: ['--resume', binding.sessionId], label: 'Claude', selectionRequired: false }
  }
  return { executable: 'agy', args: ['--conversation', binding.sessionId], label: 'Antigravity', selectionRequired: false }
}

function recoveryPicker(provider: AgentConfig['kind']): SessionInvocation | null {
  if (provider === 'codex') {
    return { executable: 'codex', args: ['resume', '--all'], label: 'Codex', selectionRequired: true }
  }
  if (provider === 'claude') {
    return { executable: 'claude', args: ['--resume'], label: 'Claude', selectionRequired: true }
  }
  return null
}

function invocationResult(agent: AgentConfig, invocation: SessionInvocation): ActionResult {
  return invocation.selectionRequired
    ? {
        ok: true,
        action: 'recovery-selection-required',
        message: `${agent.name} opened the ${invocation.label} history picker because no unique saved conversation could be identified.`,
      }
    : {
        ok: true,
        action: 'recovery-started',
        message: `${agent.name} is resuming its saved ${invocation.label} session.`,
      }
}

interface TmuxPaneState {
  target: string
  pid: number
  command: string
}

type ExistingSessionState =
  | { status: 'active' | 'unknown' }
  | { status: 'recoverable-shell'; pane: TmuxPaneState }

const SHELL_COMMANDS = new Set(['bash', 'csh', 'dash', 'elvish', 'fish', 'ksh', 'nu', 'sh', 'tcsh', 'zsh'])

export class SessionManager {
  private readonly inFlight = new Map<string, Promise<ActionResult>>()

  constructor(private readonly dependencies: SessionManagerDependencies = defaultDependencies) {}

  async listTmuxSessionNames(): Promise<Set<string>> {
    if (!await this.dependencies.commandExists('tmux')) return new Set()
    try {
      const { stdout } = await this.dependencies.execFile(
        'tmux',
        ['list-sessions', '-F', '#{session_name}'],
        { timeout: 1_500, maxBuffer: 256_000 },
      )
      return new Set(stdout.split('\n').map((value) => value.trim()).filter((value) => /^[a-zA-Z0-9_.-]{1,80}$/.test(value)))
    } catch {
      // `tmux list-sessions` exits non-zero when no server exists.
      return new Set()
    }
  }

  /**
   * Creates a brand-new detached tmux session. Unlike ensureTmuxSession this
   * never attaches to, respawns, or adopts an existing session with the same
   * name; a late name race is returned as a conflict.
   */
  async createNewTmuxSession(
    agent: AgentConfig,
    options: EnsureTmuxSessionOptions = {},
  ): Promise<ActionResult> {
    if (!agent.tmuxSession || !/^[a-zA-Z0-9_.-]{1,80}$/.test(agent.tmuxSession)) {
      return { ok: false, action: 'invalid', message: 'A valid tmux session name is required.' }
    }
    if (!agent.command.trim()) {
      return { ok: false, action: 'invalid', message: 'A fixed AI CLI launch command is required.' }
    }
    if (!await this.dependencies.commandExists('tmux')) {
      return { ok: false, action: 'unavailable', message: 'tmux is not installed.' }
    }

    const pending = this.inFlight.get(agent.tmuxSession)
    if (pending) return pending
    const operation = this.createNewLocked(agent, options).finally(() => {
      if (this.inFlight.get(agent.tmuxSession) === operation) this.inFlight.delete(agent.tmuxSession)
    })
    this.inFlight.set(agent.tmuxSession, operation)
    return operation
  }

  async ensureTmuxSession(
    agent: AgentConfig,
    options: EnsureTmuxSessionOptions = {},
  ): Promise<ActionResult> {
    if (!agent.tmuxSession) {
      return { ok: true, action: 'not-required', message: `${agent.name} does not use tmux` }
    }
    if (!await this.dependencies.commandExists('tmux')) {
      return { ok: false, action: 'unavailable', message: 'This Agent uses tmux, but tmux is not installed.' }
    }
    if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(agent.tmuxSession)) {
      return { ok: false, action: 'invalid', message: 'tmux session names may only use letters, numbers, dot, dash, and underscore.' }
    }

    const pending = this.inFlight.get(agent.tmuxSession)
    if (pending) return pending
    const operation = this.ensureLocked(agent, options).finally(() => {
      if (this.inFlight.get(agent.tmuxSession) === operation) this.inFlight.delete(agent.tmuxSession)
    })
    this.inFlight.set(agent.tmuxSession, operation)
    return operation
  }

  private async ensureLocked(agent: AgentConfig, options: EnsureTmuxSessionOptions): Promise<ActionResult> {
    const sessionTarget = `=${agent.tmuxSession}:`
    const recovery = options.recoveryBinding?.agentId === agent.id
      && options.recoveryBinding.provider === agent.kind
      && /^[a-f0-9-]{16,64}$/i.test(options.recoveryBinding.sessionId)
      ? options.recoveryBinding
      : null
    const invocation = recovery
      ? recoveryInvocation(recovery)
      : agent.command.trim() ? null : recoveryPicker(agent.kind)
    if (invocation && !await this.dependencies.commandExists(invocation.executable)) {
      return {
        ok: false,
        action: 'unavailable',
        message: `${invocation.label} is not installed, so its saved session cannot be resumed.`,
      }
    }

    const shell = this.dependencies.shell()
    const shellCommand = invocation
      ? `exec ${[invocation.executable, ...invocation.args].map(shellQuote).join(' ')}`
      : agent.command.trim()
        ? ['codex', 'claude', 'antigravity'].includes(agent.kind)
          // The provider must own the pane's foreground process identity.
          // Leaving a non-interactive shell above it makes Linux report that
          // shell as the foreground process group, so the fail-closed mobile
          // adapter cannot prove where terminal input will go.
          ? `exec ${agent.command}`
          : `${agent.command}; exec ${shellQuote(shell)}`
        : ''
    const commandArgument = shellCommand
      ? `${shellQuote(shell)} -lc ${shellQuote(shellCommand)}`
      : ''

    if (await this.hasSession(sessionTarget)) {
      const state = await this.existingSessionState(sessionTarget, agent.kind)
      if (state.status !== 'recoverable-shell') {
        return { ok: true, action: 'exists', message: `${agent.tmuxSession} is already running` }
      }
      if (!commandArgument) {
        return {
          ok: false,
          action: 'recovery-unavailable',
          message: `${agent.name} has an empty tmux shell, but no unique saved AI conversation or launch command could be found.`,
        }
      }
      options.beforeCreate?.()
      const confirmed = await this.confirmRecoverableShell(state.pane, agent.kind)
      if (!confirmed) {
        return {
          ok: false,
          action: 'recovery-raced',
          message: `${agent.name} changed while recovery was being prepared. Nothing was replaced; click again after the current command settles.`,
        }
      }
      try {
        await this.dependencies.execFile('tmux', [
          'respawn-pane',
          '-k',
          '-t', state.pane.target,
          '-c', agent.cwd || os.homedir(),
          commandArgument,
        ], { timeout: 4_000 })
        await this.renameWindow(sessionTarget, agent.name)
        return invocation
          ? invocationResult(agent, invocation)
          : { ok: true, action: 'restarted', message: `${agent.name} was restarted in its existing tmux session.` }
      } catch (error) {
        return { ok: false, action: 'error', message: error instanceof Error ? error.message : String(error) }
      }
    }

    if (!commandArgument) {
      return {
        ok: false,
        action: 'recovery-unavailable',
        message: `${agent.name} has no tmux session, and no unique saved AI conversation or launch command could be found.`,
      }
    }

    options.beforeCreate?.()
    try {
      const args = ['new-session', '-d', '-s', agent.tmuxSession, '-c', agent.cwd || os.homedir()]
      args.push(commandArgument)
      await this.dependencies.execFile('tmux', args, { timeout: 4_000 })
      await this.renameWindow(sessionTarget, agent.name)
      return invocation
        ? invocationResult(agent, invocation)
        : { ok: true, action: 'created', message: `${agent.tmuxSession} started` }
    } catch (error) {
      // An external tmux client may have created the exact session after our
      // preflight check. Treat that race as an existing session, never as a
      // reason to launch a second one under another name.
      if (await this.hasSession(sessionTarget)) {
        return { ok: true, action: 'exists', message: `${agent.tmuxSession} is already running` }
      }
      return { ok: false, action: 'error', message: error instanceof Error ? error.message : String(error) }
    }
  }

  private async createNewLocked(
    agent: AgentConfig,
    options: EnsureTmuxSessionOptions,
  ): Promise<ActionResult> {
    const sessionTarget = `=${agent.tmuxSession}:`
    if (await this.hasSession(sessionTarget)) {
      return { ok: false, action: 'conflict', message: `tmux session ${agent.tmuxSession} already exists.` }
    }
    const recovery = options.recoveryBinding?.agentId === agent.id
      && options.recoveryBinding.provider === agent.kind
      && /^[a-f0-9-]{16,64}$/i.test(options.recoveryBinding.sessionId)
      ? options.recoveryBinding
      : null
    const invocation = recovery ? recoveryInvocation(recovery) : null
    if (invocation && !await this.dependencies.commandExists(invocation.executable)) {
      return {
        ok: false,
        action: 'unavailable',
        message: `${invocation.label} is not installed, so its saved session cannot be resumed.`,
      }
    }
    const shell = this.dependencies.shell()
    // createNewTmuxSession is used only after ConsoleCore has replaced the
    // client input with one fixed provider executable. `exec` is essential:
    // Codex/Claude/Gemini/Antigravity must become the pane root instead of a
    // child of `bash -lc`, otherwise tmux control safely refuses the pane.
    const shellCommand = invocation
      ? `exec ${[invocation.executable, ...invocation.args].map(shellQuote).join(' ')}`
      : `exec ${shellQuote(agent.command.trim())}`
    const commandArgument = `${shellQuote(shell)} -lc ${shellQuote(shellCommand)}`
    options.beforeCreate?.()
    try {
      await this.dependencies.execFile('tmux', [
        'new-session',
        '-d',
        '-s', agent.tmuxSession,
        '-c', agent.cwd || os.homedir(),
        commandArgument,
      ], { timeout: 4_000 })
      await this.renameWindow(sessionTarget, agent.name)
      return invocation
        ? invocationResult(agent, invocation)
        : { ok: true, action: 'created', message: `${agent.name} started in tmux session ${agent.tmuxSession}.` }
    } catch (error) {
      if (await this.hasSession(sessionTarget)) {
        return { ok: false, action: 'conflict', message: `tmux session ${agent.tmuxSession} was created by another process.` }
      }
      return { ok: false, action: 'error', message: error instanceof Error ? error.message : String(error) }
    }
  }

  private async hasSession(sessionTarget: string): Promise<boolean> {
    try {
      await this.dependencies.execFile('tmux', ['has-session', '-t', sessionTarget], { timeout: 1_500 })
      return true
    } catch {
      return false
    }
  }

  private async renameWindow(sessionTarget: string, name: string): Promise<void> {
    await this.dependencies.execFile(
      'tmux',
      ['rename-window', '-t', sessionTarget, safeTitle(name)],
      { timeout: 1_500 },
    ).catch(() => undefined)
  }

  private async existingSessionState(
    sessionTarget: string,
    provider: AgentConfig['kind'],
  ): Promise<ExistingSessionState> {
    if (provider !== 'codex' && provider !== 'claude' && provider !== 'antigravity') return { status: 'active' }
    try {
      const { stdout } = await this.dependencies.execFile('tmux', [
        'list-panes',
        '-t', sessionTarget,
        '-F', '#{pane_id}\t#{pane_pid}\t#{pane_dead}\t#{pane_current_command}',
      ], { timeout: 1_500, maxBuffer: 128_000 })
      const panes = stdout.split('\n').flatMap((line): TmuxPaneState[] => {
        const [target, rawPid, dead, command] = line.trim().split('\t')
        const pid = Number(rawPid)
        if (!/^%\d+$/.test(target ?? '') || !Number.isSafeInteger(pid) || pid < 1 || dead !== '0' || !command) return []
        return [{ target, pid, command: pathBasename(command) }]
      })
      if (panes.length !== 1 || !SHELL_COMMANDS.has(panes[0].command)) return { status: 'active' }
      const providerRunning = await this.providerProcessExists(panes[0].pid, provider)
      if (providerRunning == null) return { status: 'unknown' }
      return providerRunning ? { status: 'active' } : { status: 'recoverable-shell', pane: panes[0] }
    } catch {
      return { status: 'unknown' }
    }
  }

  private async confirmRecoverableShell(pane: TmuxPaneState, provider: AgentConfig['kind']): Promise<boolean> {
    try {
      const { stdout } = await this.dependencies.execFile('tmux', [
        'display-message',
        '-p',
        '-t', pane.target,
        '#{pane_pid}\t#{pane_dead}\t#{pane_current_command}',
      ], { timeout: 1_500, maxBuffer: 16_384 })
      const [rawPid, dead, command] = stdout.trim().split('\t')
      if (Number(rawPid) !== pane.pid || dead !== '0' || !SHELL_COMMANDS.has(pathBasename(command ?? ''))) return false
      return await this.providerProcessExists(pane.pid, provider) === false
    } catch {
      return false
    }
  }

  private async providerProcessExists(rootPid: number, provider: AgentConfig['kind']): Promise<boolean | null> {
    try {
      const { stdout } = await this.dependencies.execFile('ps', ['-eo', 'pid=,ppid=,comm=,args='], {
        timeout: 1_500,
        maxBuffer: 2_000_000,
      })
      const processes: Array<{ pid: number; ppid: number; command: string; args: string }> = []
      for (const line of stdout.split('\n')) {
        const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/)
        if (!match) continue
        processes.push({ pid: Number(match[1]), ppid: Number(match[2]), command: match[3], args: match[4] })
      }
      const descendants = new Set<number>([rootPid])
      let changed = true
      while (changed) {
        changed = false
        for (const processInfo of processes) {
          if (!descendants.has(processInfo.ppid) || descendants.has(processInfo.pid)) continue
          descendants.add(processInfo.pid)
          changed = true
        }
      }
      return processes.some((processInfo) => (
        processInfo.pid !== rootPid
        && descendants.has(processInfo.pid)
        && classifyProcess(processInfo.command, processInfo.args, '?') === provider
      ))
    } catch {
      return null
    }
  }
}

function pathBasename(value: string): string {
  return value.trim().split('/').at(-1)?.toLocaleLowerCase() ?? ''
}
