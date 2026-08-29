import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { ActionResult, AgentKind } from '../../shared/types'
import type { RemoteTerminalKey } from '../../shared/remote-protocol'
import { classifyProcess } from '../services/classification'

const execFileAsync = promisify(execFile)
const ANSI_PATTERN = /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g
const MAX_REMOTE_MESSAGE_BYTES = 8 * 1024
const MAX_CAPTURE_BYTES = 16 * 1024
const MIN_PASTE_SETTLE_MS = 220
const MAX_PASTE_SETTLE_MS = 600
const MODE_CANCEL_SETTLE_MS = 40
const SUBMIT_SETTLE_MS = 80
const SHELL_COMMANDS = new Set(['bash', 'csh', 'dash', 'elvish', 'fish', 'ksh', 'nu', 'sh', 'tcsh', 'zsh'])
type TmuxAiKind = Extract<AgentKind, 'codex' | 'claude' | 'antigravity'>

export interface TmuxProcessIdentity {
  session: string
  paneId: string
  panePid: number
  foregroundPid: number
  foregroundStartTime: string
  command: string
  commandLineHash: string
  kind: Extract<AgentKind, 'codex' | 'claude' | 'antigravity'>
  paneInMode: boolean
  paneInputOff: boolean
}

export interface TmuxCommandRunner {
  exec(file: string, args: string[], options?: { timeout?: number; maxBuffer?: number }): Promise<{ stdout: string }>
  writeStdin(file: string, args: string[], input: string, options?: { timeout?: number }): Promise<void>
  readFile(filePath: string): Promise<string>
  delay(milliseconds: number): Promise<void>
}

function defaultRunner(): TmuxCommandRunner {
  return {
    exec: async (file, args, options) => {
      const result = await execFileAsync(file, args, {
        timeout: options?.timeout ?? 2_500,
        maxBuffer: options?.maxBuffer ?? 1_000_000,
      })
      return { stdout: result.stdout }
    },
    writeStdin: (file, args, input, options) => new Promise<void>((resolve, reject) => {
      const child = spawn(file, args, { stdio: ['pipe', 'ignore', 'pipe'] })
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error(`${file} did not finish within the allowed time.`))
      }, options?.timeout ?? 2_500)
      timer.unref()
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        stderr = `${stderr}${chunk}`.slice(-2_000)
      })
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('exit', (code, signal) => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(new Error(`${file} exited with ${String(code ?? signal)}${stderr.trim() ? `: ${stderr.trim()}` : ''}`))
      })
      child.stdin.end(input)
    }),
    readFile: (filePath) => fs.readFile(filePath, 'utf8'),
    delay: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  }
}

function validateSession(session: string): string {
  const value = session.trim()
  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(value)) {
    throw new Error('The tmux session name is invalid.')
  }
  return value
}

function aiCommandKind(value: string): TmuxAiKind | null {
  const command = path.basename(value.trim()).toLowerCase()
  if (command === 'codex' || command === 'codex.exe' || /^codex[-_][a-z0-9._-]+$/.test(command)) return 'codex'
  if (command === 'claude' || command === 'claude.exe' || /^claude[-_][a-z0-9._-]+$/.test(command)) return 'claude'
  if (command === 'agy' || command === 'antigravity-cli' || command === 'gemini') return 'antigravity'
  return null
}

interface LinuxProcessStat {
  state: string
  parentPid: number
  processGroup: number
  session: number
  terminal: number
  foregroundProcessGroup: number
  startTime: string
}

interface InspectedProcess {
  pid: number
  command: string
  commandLine: string
  kind: TmuxAiKind | null
  stat: LinuxProcessStat
}

function parseProcessStat(stat: string): LinuxProcessStat {
  const endOfCommand = stat.lastIndexOf(')')
  if (endOfCommand < 0) throw new Error('The foreground process identity could not be read.')
  const fields = stat.slice(endOfCommand + 2).trim().split(/\s+/)
  const parentPid = Number(fields[1])
  const processGroup = Number(fields[2])
  const session = Number(fields[3])
  const terminal = Number(fields[4])
  const foregroundProcessGroup = Number(fields[5])
  const startTime = fields[19]
  if (!fields[0]
    || !Number.isInteger(parentPid)
    || !Number.isInteger(processGroup)
    || !Number.isInteger(session)
    || !Number.isInteger(terminal)
    || !Number.isInteger(foregroundProcessGroup)
    || !startTime
    || !/^\d+$/.test(startTime)) {
    throw new Error('The foreground process start time could not be read.')
  }
  return {
    state: fields[0],
    parentPid,
    processGroup,
    session,
    terminal,
    foregroundProcessGroup,
    startTime,
  }
}

function childProcessIds(stdout: string, parentPid: number): number[] {
  const result = new Set<number>()
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)(?:\s+.*)?$/.exec(line)
    if (!match || Number(match[2]) !== parentPid) continue
    const pid = Number(match[1])
    if (Number.isInteger(pid) && pid > 1) result.add(pid)
  }
  return [...result]
}

function sameIdentity(actual: TmuxProcessIdentity, expected: TmuxProcessIdentity): boolean {
  return actual.session === expected.session
    && actual.paneId === expected.paneId
    && actual.panePid === expected.panePid
    && actual.foregroundPid === expected.foregroundPid
    && actual.foregroundStartTime === expected.foregroundStartTime
    && actual.command === expected.command
    && actual.commandLineHash === expected.commandLineHash
    && actual.kind === expected.kind
}

function pasteSettleMilliseconds(text: string): number {
  return Math.min(
    MAX_PASTE_SETTLE_MS,
    MIN_PASTE_SETTLE_MS + Math.ceil(Buffer.byteLength(text, 'utf8') / 24),
  )
}

function safeMessage(value: string): string {
  const text = value.replace(/\r\n?/g, '\n').trim()
  if (!text) throw new Error('A non-empty message is required.')
  if (Buffer.byteLength(text, 'utf8') > MAX_REMOTE_MESSAGE_BYTES) {
    throw new Error('The message exceeds the 8 KiB remote limit.')
  }
  if (/[\u0000\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
    throw new Error('The message contains unsupported control characters.')
  }
  return text
}

function bufferName(requestId: string): string {
  const normalized = requestId.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 80)
  if (!normalized) throw new Error('The request ID is invalid.')
  return `agent-console-${normalized}`
}

function terminalKeyHex(key: RemoteTerminalKey): string {
  if (key === 'tab') return '09'
  if (key === 'enter') return '0d'
  if (key === 'escape') return '1b'
  const character = key.slice('ctrl:'.length)
  const codePoint = character.codePointAt(0)
  if (character.length !== 1 || codePoint == null) throw new Error('The terminal key is invalid.')
  if (/^[a-z]$/.test(character)) return (codePoint & 0x1f).toString(16).padStart(2, '0')
  const controls: Record<string, number> = {
    '@': 0x00,
    '[': 0x1b,
    '\\': 0x1c,
    ']': 0x1d,
    '^': 0x1e,
    '_': 0x1f,
    '?': 0x7f,
  }
  const control = controls[character]
  if (control == null) throw new Error('The terminal Ctrl combination is invalid.')
  return control.toString(16).padStart(2, '0')
}

export class TmuxControlAdapter {
  constructor(private readonly runner: TmuxCommandRunner = defaultRunner()) {}

  private async inspectProcess(pid: number): Promise<InspectedProcess> {
    const [processName, statValue, commandLineValue] = await Promise.all([
      this.runner.exec('ps', ['-o', 'comm=', '-p', String(pid)], {
        timeout: 1_500,
        maxBuffer: 20_000,
      }),
      this.runner.readFile(`/proc/${pid}/stat`),
      this.runner.readFile(`/proc/${pid}/cmdline`),
    ])
    const command = path.basename(processName.stdout.trim())
    const commandLine = commandLineValue.replace(/\0/g, ' ').trim()
    const classified = classifyProcess(command, commandLine)
    const kind = aiCommandKind(command)
      ?? (classified === 'codex' || classified === 'claude' || classified === 'antigravity' ? classified : null)
    return {
      pid,
      command,
      commandLine,
      kind,
      stat: parseProcessStat(statValue),
    }
  }

  /**
   * v0.6.14-v0.6.16 created AI panes as `bash -lc 'provider; exec bash'`.
   * Non-interactive bash keeps itself and the provider child in one foreground
   * process group, so tpgid points at bash even while the provider owns the
   * visible TUI. Preserve those live sessions only when one direct AI child is
   * proven to share the exact tmux PTY, session and foreground process group.
   * Any ambiguity remains read-only.
   */
  private async inspectLegacyWrappedProvider(
    wrapper: InspectedProcess,
    expectedKind?: AgentKind,
  ): Promise<InspectedProcess | null> {
    if (!SHELL_COMMANDS.has(wrapper.command.toLowerCase())
      || wrapper.stat.processGroup !== wrapper.pid
      || wrapper.stat.foregroundProcessGroup !== wrapper.pid
      || wrapper.stat.terminal === 0) {
      return null
    }
    let stdout = ''
    try {
      const children = await this.runner.exec(
        'ps',
        ['-ww', '-o', 'pid=,ppid=,comm=,args=', '--ppid', String(wrapper.pid)],
        { timeout: 1_500, maxBuffer: 200_000 },
      )
      stdout = children.stdout
    } catch {
      return null
    }
    const pids = childProcessIds(stdout, wrapper.pid)
    if (pids.length === 0 || pids.length > 32) return null
    const inspected = await Promise.all(pids.map(async (pid) => {
      try {
        return await this.inspectProcess(pid)
      } catch {
        return null
      }
    }))
    const candidates = inspected.filter((item): item is InspectedProcess => Boolean(item
      && item.kind
      && (!expectedKind || item.kind === expectedKind)
      && item.stat.parentPid === wrapper.pid
      && item.stat.processGroup === wrapper.pid
      && item.stat.session === wrapper.stat.session
      && item.stat.terminal === wrapper.stat.terminal
      && item.stat.foregroundProcessGroup === wrapper.pid
      && !/[ZTX]/.test(item.stat.state)))
    return candidates.length === 1 ? candidates[0] : null
  }

  async inspect(sessionValue: string, expectedKind?: AgentKind): Promise<TmuxProcessIdentity> {
    const session = validateSession(sessionValue)
    // A bare target such as "codex" may be resolved by tmux as a prefix,
    // window name, or session-group name (for example to "codex3"). The
    // leading '=' forces an exact session-name match, while the trailing ':'
    // selects that session's current window. This also prevents a linked
    // session alias from silently cross-binding to another configured Agent.
    const sessionTarget = `=${session}:`
    const format = [
      '#{pane_id}',
      '#{pane_pid}',
      '#{pane_current_command}',
      '#{pane_dead}',
      '#{pane_in_mode}',
      '#{pane_input_off}',
    ].join('\t')
    const { stdout } = await this.runner.exec('tmux', ['list-panes', '-t', sessionTarget, '-F', format], {
      timeout: 2_500,
      maxBuffer: 100_000,
    })
    const rows = stdout.split('\n').map((row) => row.trim()).filter(Boolean)
    if (rows.length !== 1) {
      throw new Error('Remote control requires exactly one pane in the configured tmux session.')
    }
    const [paneId, panePidText, currentCommand, dead, paneInModeText, paneInputOffText] = rows[0].split('\t')
    const panePid = Number(panePidText)
    if (!/^%\d+$/.test(paneId ?? '') || !Number.isInteger(panePid) || panePid <= 1 || dead === '1') {
      throw new Error('The configured tmux pane is not safely actionable.')
    }
    const paneKind = aiCommandKind(currentCommand ?? '')

    const foreground = await this.runner.exec('ps', ['-o', 'tpgid=', '-p', String(panePid)], {
      timeout: 1_500,
      maxBuffer: 20_000,
    })
    const foregroundPid = Number(foreground.stdout.trim())
    if (!Number.isInteger(foregroundPid) || foregroundPid <= 1) {
      throw new Error('The foreground AI CLI process could not be identified.')
    }
    let processInfo = await this.inspectProcess(foregroundPid)
    if (!processInfo.kind) {
      processInfo = await this.inspectLegacyWrappedProvider(processInfo, expectedKind) ?? processInfo
    }
    const processKind = processInfo.kind
    if (!processKind || paneKind && processKind !== paneKind || expectedKind && processKind !== expectedKind) {
      throw new Error('The tmux foreground process is not the expected AI CLI; remote input was refused.')
    }
    return {
      session,
      paneId,
      panePid,
      foregroundPid: processInfo.pid,
      foregroundStartTime: processInfo.stat.startTime,
      command: processInfo.command,
      commandLineHash: createHash('sha256').update(processInfo.commandLine).digest('hex'),
      kind: processKind,
      paneInMode: paneInModeText === '1',
      paneInputOff: paneInputOffText === '1',
    }
  }

  private async preparePaneForInput(
    session: string,
    expectedIdentity: TmuxProcessIdentity,
    phase: string,
  ): Promise<TmuxProcessIdentity> {
    let actual = await this.inspect(session)
    if (!sameIdentity(actual, expectedIdentity)) {
      throw new Error(`The AI CLI process changed ${phase}; remote input was refused.`)
    }
    if (actual.paneInputOff) {
      throw new Error('The verified tmux pane has input disabled; remote input was refused.')
    }
    if (!actual.paneInMode) return actual

    // A pane in tmux copy/view mode does not forward injected keys or pasted
    // bytes to its foreground application. A phone-side Send is an explicit
    // request to operate the CLI, so leave that transient mode first and then
    // re-prove both the process identity and the pane input state.
    await this.runner.exec('tmux', ['send-keys', '-X', '-t', actual.paneId, 'cancel'], { timeout: 1_500 })
    await this.runner.delay(MODE_CANCEL_SETTLE_MS)
    actual = await this.inspect(session)
    if (!sameIdentity(actual, expectedIdentity)) {
      throw new Error(`The AI CLI process changed while tmux mode was closed ${phase}.`)
    }
    if (actual.paneInputOff || actual.paneInMode) {
      throw new Error('The verified tmux pane did not return to its normal input mode.')
    }
    return actual
  }

  async sendMessage(
    session: string,
    expectedIdentity: TmuxProcessIdentity,
    value: string,
    requestId: string,
  ): Promise<ActionResult> {
    const text = safeMessage(value)
    const actual = await this.preparePaneForInput(session, expectedIdentity, 'before delivery')
    if (!sameIdentity(actual, expectedIdentity)) {
      throw new Error('The AI CLI process changed after this task was observed; remote input was refused.')
    }
    const name = bufferName(requestId)
    await this.runner.writeStdin('tmux', ['load-buffer', '-b', name, '-'], text, { timeout: 2_500 })
    try {
      let rechecked = await this.preparePaneForInput(session, expectedIdentity, 'before the message could be delivered')
      // Deliver one bracketed-paste event first. Keep LF bytes intact so a
      // multiline prompt is never converted into a series of carriage-return
      // submissions by tmux. No shell or command parser sees the message.
      await this.runner.exec('tmux', [
        'paste-buffer', '-p', '-r', '-b', name, '-t', rechecked.paneId, '-d',
      ], { timeout: 2_500 })

      // Codex, Claude, and especially terminal UIs implemented on an async UI
      // loop may receive Paste and Enter in the same input batch. In that case
      // Enter observes the old editor state: text appears, but the turn is not
      // submitted until the user's next message supplies another Enter. Give
      // the editor one bounded local settling interval, then re-prove the exact
      // foreground process before sending the submit key separately.
      await this.runner.delay(pasteSettleMilliseconds(text))
      rechecked = await this.preparePaneForInput(session, expectedIdentity, 'between paste and submit')
      await this.runner.exec('tmux', ['send-keys', '-t', rechecked.paneId, 'Enter'], { timeout: 1_500 })
      await this.runner.delay(SUBMIT_SETTLE_MS)
      const delivered = await this.inspect(session)
      if (!sameIdentity(delivered, expectedIdentity)) {
        throw new Error('The AI CLI process changed while the message was submitted.')
      }
      if (delivered.paneInputOff || delivered.paneInMode) {
        throw new Error('The verified tmux pane stopped accepting normal input while the message was submitted.')
      }
      return {
        ok: true,
        action: 'message-delivered',
        message: 'The message and a separately ordered submit key were delivered to the verified AI CLI pane.',
      }
    } finally {
      await this.runner.exec('tmux', ['delete-buffer', '-b', name], { timeout: 1_500 }).catch(() => undefined)
    }
  }

  async interrupt(session: string, expectedIdentity: TmuxProcessIdentity): Promise<ActionResult> {
    const actual = await this.inspect(session)
    if (!sameIdentity(actual, expectedIdentity)) {
      throw new Error('The AI CLI process changed after this task was observed; interrupt was refused.')
    }
    await this.runner.exec('tmux', ['send-keys', '-t', actual.paneId, 'C-c'], { timeout: 1_500 })
    return { ok: true, action: 'interrupted', message: 'Interrupt was sent to the verified AI CLI pane.' }
  }

  async sendKey(
    session: string,
    expectedIdentity: TmuxProcessIdentity,
    key: RemoteTerminalKey,
  ): Promise<ActionResult> {
    const actual = await this.preparePaneForInput(session, expectedIdentity, 'before the key could be delivered')
    await this.runner.exec('tmux', [
      'send-keys', '-H', '-t', actual.paneId, terminalKeyHex(key),
    ], { timeout: 1_500 })
    const rechecked = await this.inspect(session)
    if (!sameIdentity(rechecked, expectedIdentity)) {
      throw new Error('The AI CLI process changed while the key was delivered.')
    }
    return { ok: true, action: 'key-delivered', message: 'The key was sent to the verified AI CLI pane.' }
  }

  async toggleHistory(session: string, expectedIdentity: TmuxProcessIdentity): Promise<ActionResult> {
    const actual = await this.inspect(session)
    if (!sameIdentity(actual, expectedIdentity)) {
      throw new Error('The AI CLI process changed after this task was observed; history toggle was refused.')
    }
    await this.runner.exec('tmux', ['send-keys', '-t', actual.paneId, 'C-t'], { timeout: 1_500 })
    const rechecked = await this.inspect(session)
    if (!sameIdentity(rechecked, expectedIdentity)) {
      throw new Error('The AI CLI process changed while history was toggled.')
    }
    return { ok: true, action: 'history-toggled', message: 'Ctrl+T was sent to the verified AI CLI pane.' }
  }

  async captureSafeOutput(session: string, expectedIdentity: TmuxProcessIdentity): Promise<string> {
    const actual = await this.inspect(session)
    if (!sameIdentity(actual, expectedIdentity)) {
      throw new Error('The AI CLI process changed after this task was observed; output was refused.')
    }
    const { stdout } = await this.runner.exec('tmux', ['capture-pane', '-p', '-t', actual.paneId, '-S', '-80'], {
      timeout: 2_000,
      maxBuffer: 200_000,
    })
    const rechecked = await this.inspect(session)
    if (!sameIdentity(rechecked, expectedIdentity)) {
      throw new Error('The AI CLI process changed while output was captured; the terminal frame was refused.')
    }
    return stdout
      .replace(ANSI_PATTERN, '')
      .replace(/\r/g, '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .slice(-MAX_CAPTURE_BYTES)
  }
}
