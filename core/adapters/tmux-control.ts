import { execFile, spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { ActionResult, AgentKind } from '../../shared/types'

const execFileAsync = promisify(execFile)
const ANSI_PATTERN = /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g
const MAX_REMOTE_MESSAGE_BYTES = 8 * 1024
const MAX_CAPTURE_BYTES = 16 * 1024

export interface TmuxProcessIdentity {
  session: string
  paneId: string
  panePid: number
  foregroundPid: number
  foregroundStartTime: string
  command: string
}

export interface TmuxCommandRunner {
  exec(file: string, args: string[], options?: { timeout?: number; maxBuffer?: number }): Promise<{ stdout: string }>
  writeStdin(file: string, args: string[], input: string, options?: { timeout?: number }): Promise<void>
  readFile(filePath: string): Promise<string>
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
  }
}

function validateSession(session: string): string {
  const value = session.trim()
  if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(value)) {
    throw new Error('The tmux session name is invalid.')
  }
  return value
}

function aiCommandKind(value: string): Extract<AgentKind, 'codex' | 'claude' | 'antigravity'> | null {
  const command = path.basename(value.trim()).toLowerCase()
  if (command === 'codex' || command === 'codex.exe' || /^codex[-_][a-z0-9._-]+$/.test(command)) return 'codex'
  if (command === 'claude' || command === 'claude.exe' || /^claude[-_][a-z0-9._-]+$/.test(command)) return 'claude'
  if (command === 'agy' || command === 'antigravity-cli') return 'antigravity'
  return null
}

function parseStartTime(stat: string): string {
  const endOfCommand = stat.lastIndexOf(')')
  if (endOfCommand < 0) throw new Error('The foreground process identity could not be read.')
  const fields = stat.slice(endOfCommand + 2).trim().split(/\s+/)
  const startTime = fields[19]
  if (!startTime || !/^\d+$/.test(startTime)) {
    throw new Error('The foreground process start time could not be read.')
  }
  return startTime
}

function sameIdentity(actual: TmuxProcessIdentity, expected: TmuxProcessIdentity): boolean {
  return actual.session === expected.session
    && actual.paneId === expected.paneId
    && actual.panePid === expected.panePid
    && actual.foregroundPid === expected.foregroundPid
    && actual.foregroundStartTime === expected.foregroundStartTime
    && actual.command === expected.command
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

export class TmuxControlAdapter {
  constructor(private readonly runner: TmuxCommandRunner = defaultRunner()) {}

  async inspect(sessionValue: string): Promise<TmuxProcessIdentity> {
    const session = validateSession(sessionValue)
    // A bare target such as "codex" may be resolved by tmux as a prefix,
    // window name, or session-group name (for example to "codex3"). The
    // leading '=' forces an exact session-name match, while the trailing ':'
    // selects that session's current window. This also prevents a linked
    // session alias from silently cross-binding to another configured Agent.
    const sessionTarget = `=${session}:`
    const format = ['#{pane_id}', '#{pane_pid}', '#{pane_current_command}', '#{pane_dead}'].join('\t')
    const { stdout } = await this.runner.exec('tmux', ['list-panes', '-t', sessionTarget, '-F', format], {
      timeout: 2_500,
      maxBuffer: 100_000,
    })
    const rows = stdout.split('\n').map((row) => row.trim()).filter(Boolean)
    if (rows.length !== 1) {
      throw new Error('Remote control requires exactly one pane in the configured tmux session.')
    }
    const [paneId, panePidText, currentCommand, dead] = rows[0].split('\t')
    const panePid = Number(panePidText)
    if (!/^%\d+$/.test(paneId ?? '') || !Number.isInteger(panePid) || panePid <= 1 || dead === '1') {
      throw new Error('The configured tmux pane is not safely actionable.')
    }
    const paneKind = aiCommandKind(currentCommand ?? '')
    if (!paneKind) {
      throw new Error('The tmux pane is no longer running a supported AI CLI; remote input was refused.')
    }

    const foreground = await this.runner.exec('ps', ['-o', 'tpgid=', '-p', String(panePid)], {
      timeout: 1_500,
      maxBuffer: 20_000,
    })
    const foregroundPid = Number(foreground.stdout.trim())
    if (!Number.isInteger(foregroundPid) || foregroundPid <= 1) {
      throw new Error('The foreground AI CLI process could not be identified.')
    }
    const processName = await this.runner.exec('ps', ['-o', 'comm=', '-p', String(foregroundPid)], {
      timeout: 1_500,
      maxBuffer: 20_000,
    })
    const command = path.basename(processName.stdout.trim())
    if (aiCommandKind(command) !== paneKind) {
      throw new Error('The tmux foreground process is not the expected AI CLI; remote input was refused.')
    }
    const stat = await this.runner.readFile(`/proc/${foregroundPid}/stat`)
    return {
      session,
      paneId,
      panePid,
      foregroundPid,
      foregroundStartTime: parseStartTime(stat),
      command,
    }
  }

  async sendMessage(
    session: string,
    expectedIdentity: TmuxProcessIdentity,
    value: string,
    requestId: string,
  ): Promise<ActionResult> {
    const text = safeMessage(value)
    const actual = await this.inspect(session)
    if (!sameIdentity(actual, expectedIdentity)) {
      throw new Error('The AI CLI process changed after this task was observed; remote input was refused.')
    }
    const name = bufferName(requestId)
    await this.runner.writeStdin('tmux', ['load-buffer', '-b', name, '-'], text, { timeout: 2_500 })
    try {
      const rechecked = await this.inspect(session)
      if (!sameIdentity(rechecked, expectedIdentity)) {
        throw new Error('The AI CLI process changed before the message could be delivered.')
      }
      // Keep paste + submit in one tmux invocation. A second invocation would
      // create a larger race window in which the pane could return to a shell
      // after receiving attacker-controlled text but before receiving Enter.
      // Every interpolated token below is validated before it reaches tmux's
      // command parser; no shell is involved.
      await this.runner.exec('tmux', [
        // Let an AI TUI that requested bracketed paste receive the message as
        // one atomic paste event before Enter. Without -p, fast UTF-8 input and
        // the immediately following Enter may be processed as an unfinished
        // series of ordinary key events by full-screen terminal UIs.
        'paste-buffer', '-p', '-b', name, '-t', actual.paneId, '-d',
        ';',
        'send-keys', '-t', actual.paneId, 'Enter',
      ], { timeout: 2_500 })
      const delivered = await this.inspect(session)
      if (!sameIdentity(delivered, expectedIdentity)) {
        throw new Error('The AI CLI process changed while the message was submitted.')
      }
      return { ok: true, action: 'message-delivered', message: 'The message was delivered to the verified AI CLI pane.' }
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
