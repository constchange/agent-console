import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { ActionResult, RuntimeAgent } from '../../shared/types'
import type { RemoteTerminalKey } from '../../shared/remote-protocol'
import { isAiCliKind } from '../../shared/types'
import { classifyProcess } from '../services/classification'

const execFileAsync = promisify(execFile)
const MAX_REMOTE_MESSAGE_BYTES = 8 * 1024
const MAX_FRAME_BYTES = 16 * 1024
const MIN_TYPE_SETTLE_MS = 220
const MAX_TYPE_SETTLE_MS = 600
const SUBMIT_SETTLE_MS = 80

export interface DirectTerminalIdentity {
  pid: number
  startTime: string
  command: string
  commandLineHash: string
  terminal: string
  workingDirectory: string
  windowId: string
}

export interface DirectTerminalCommandRunner {
  exec(file: string, args: string[], options?: { timeout?: number; maxBuffer?: number }): Promise<{ stdout: string }>
  readFile(filePath: string): Promise<string>
  readlink(filePath: string): Promise<string>
  appendFile(filePath: string, value: string): Promise<void>
  delay(milliseconds: number): Promise<void>
}

function defaultRunner(): DirectTerminalCommandRunner {
  return {
    exec: async (file, args, options) => {
      const result = await execFileAsync(file, args, {
        encoding: 'utf8',
        timeout: options?.timeout ?? 2_000,
        maxBuffer: options?.maxBuffer ?? 256_000,
      })
      return { stdout: String(result.stdout) }
    },
    readFile: (filePath) => fs.readFile(filePath, 'utf8'),
    readlink: (filePath) => fs.readlink(filePath),
    appendFile: (filePath, value) => fs.appendFile(filePath, value, { encoding: 'utf8' }),
    delay: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  }
}

function parseStartTime(stat: string): string {
  const endOfCommand = stat.lastIndexOf(')')
  if (endOfCommand < 0) throw new Error('The direct AI CLI process identity could not be read.')
  const fields = stat.slice(endOfCommand + 2).trim().split(/\s+/)
  const startTime = fields[19]
  if (!startTime || !/^\d+$/.test(startTime)) {
    throw new Error('The direct AI CLI process start time could not be read.')
  }
  return startTime
}

function interactiveTerminal(value: string): string | null {
  const terminal = value.trim()
  return /^\/dev\/pts\/\d+$/.test(terminal) || /^\/dev\/tty\d+$/.test(terminal)
    ? terminal
    : null
}

function safeMessage(value: string): string {
  const text = value.replace(/\r\n?/g, '\n').trim()
  if (!text) throw new Error('A non-empty message is required.')
  if (text.includes('\n')) {
    throw new Error('Direct terminal input accepts one line at a time so it cannot submit unintended shell commands.')
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_REMOTE_MESSAGE_BYTES) {
    throw new Error('The message exceeds the 8 KiB remote limit.')
  }
  if (/[\u0000-\u001f\u007f]/.test(text)) {
    throw new Error('The message contains unsupported control characters.')
  }
  return text
}

function typeSettleMilliseconds(text: string): number {
  return Math.min(
    MAX_TYPE_SETTLE_MS,
    MIN_TYPE_SETTLE_MS + Math.ceil(Buffer.byteLength(text, 'utf8') / 24),
  )
}

function xdotoolKey(key: RemoteTerminalKey): string {
  if (key === 'tab') return 'Tab'
  if (key === 'enter') return 'Return'
  if (key === 'escape') return 'Escape'
  const character = key.slice('ctrl:'.length)
  const names: Record<string, string> = {
    '@': 'at',
    '[': 'bracketleft',
    '\\': 'backslash',
    ']': 'bracketright',
    '^': 'asciicircum',
    '_': 'underscore',
    '?': 'question',
  }
  if (/^[a-z]$/.test(character)) return `ctrl+${character}`
  if (names[character]) return `ctrl+${names[character]}`
  throw new Error('The terminal key is invalid.')
}

function cleanFrameText(value: string, maxCharacters: number): string {
  return Array.from(value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()).slice(0, maxCharacters).join('')
}

function frameForAgent(agent: RuntimeAgent): string {
  const lines = [
    'Direct desktop terminal (verified X11 window)',
    'Without tmux, terminal scrollback cannot be captured safely. The status and provider transcript summary below update from the bound CLI process.',
    `Status: ${agent.status}`,
  ]
  const session = agent.aiSession
  if (session?.latestPrompt) lines.push(`Latest input: ${cleanFrameText(session.latestPrompt, 500)}`)
  if (session?.lastCompletedResponse) lines.push(`Latest completed response: ${cleanFrameText(session.lastCompletedResponse, 1_000)}`)
  if (!session?.latestPrompt && !session?.lastCompletedResponse) {
    lines.push('No provider transcript summary is available yet.')
  }
  return Buffer.from(lines.join('\n\n'), 'utf8').subarray(0, MAX_FRAME_BYTES).toString('utf8')
}

interface DesktopWindowRecord {
  id: string
  title: string
}

function parseWindows(output: string): DesktopWindowRecord[] {
  const records: DesktopWindowRecord[] = []
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(0x[0-9a-f]+)\s+\S+\s+\S+\s+(.*)$/i)
    if (match) records.push({ id: match[1].toLowerCase(), title: match[2] })
  }
  return records
}

function safeWindowTitle(value: string | undefined): string | null {
  if (value == null || Buffer.byteLength(value, 'utf8') > 1_024 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    return null
  }
  return value
}

function processIdentityMatches(
  actual: Omit<DirectTerminalIdentity, 'windowId'>,
  expected: DirectTerminalIdentity,
): boolean {
  return actual.pid === expected.pid
    && actual.startTime === expected.startTime
    && actual.command === expected.command
    && actual.commandLineHash === expected.commandLineHash
    && actual.terminal === expected.terminal
    && actual.workingDirectory === expected.workingDirectory
}

export function sameDirectTerminalIdentity(
  left: DirectTerminalIdentity,
  right: DirectTerminalIdentity,
): boolean {
  return processIdentityMatches(left, right) && left.windowId === right.windowId
}

/**
 * Compatibility control for an AI CLI attached directly to an X11 terminal.
 * A fresh, random OSC title proves the exact PTY-to-window association before
 * every effect. xdotool receives argv directly (never through a shell). Text
 * and Return are deliberately ordered as separate events so an asynchronous
 * terminal UI can commit the edited text before it handles submission.
 */
export class DirectTerminalControlAdapter {
  private readonly cachedIdentities = new Map<string, DirectTerminalIdentity>()

  constructor(
    private readonly runner: DirectTerminalCommandRunner = defaultRunner(),
    private readonly environment: Readonly<Record<string, string | undefined>> = process.env,
  ) {}

  async inspect(agent: RuntimeAgent): Promise<DirectTerminalIdentity> {
    const processIdentity = await this.inspectProcess(agent)
    const cached = this.cachedIdentities.get(agent.id)
    if (cached
      && processIdentityMatches(processIdentity, cached)
      && await this.windowStillExists(cached.windowId)) {
      return cached
    }
    const windowId = await this.findExactWindow(agent.id, processIdentity)
    const identity = { ...processIdentity, windowId }
    this.cachedIdentities.set(agent.id, identity)
    return identity
  }

  async sendMessage(
    agent: RuntimeAgent,
    expected: DirectTerminalIdentity,
    value: string,
  ): Promise<ActionResult> {
    const text = safeMessage(value)
    const processIdentity = await this.inspectProcess(agent)
    if (!processIdentityMatches(processIdentity, expected)) {
      throw new Error('The direct AI CLI process changed; remote input was refused.')
    }
    const actual = {
      ...processIdentity,
      windowId: await this.findExactWindow(agent.id, processIdentity),
    }
    if (!sameDirectTerminalIdentity(actual, expected)) {
      throw new Error('The direct AI CLI process or terminal window changed; remote input was refused.')
    }
    this.cachedIdentities.set(agent.id, actual)
    await this.runner.exec('xdotool', [
      'windowactivate', '--sync', actual.windowId,
      'type', '--window', actual.windowId, '--clearmodifiers', '--delay', '0', '--', text,
    ], { timeout: 5_000, maxBuffer: 64_000 })
    await this.runner.delay(typeSettleMilliseconds(text))

    const recheckedProcess = await this.inspectProcess(agent)
    if (!processIdentityMatches(recheckedProcess, expected)) {
      throw new Error('The direct AI CLI process changed between text input and submission.')
    }
    const recheckedWindow = await this.findExactWindow(agent.id, recheckedProcess)
    if (recheckedWindow !== expected.windowId) {
      throw new Error('The direct AI CLI terminal window changed between text input and submission.')
    }
    await this.runner.exec('xdotool', [
      'key', '--window', recheckedWindow, '--clearmodifiers', 'Return',
    ], { timeout: 3_000, maxBuffer: 64_000 })
    await this.runner.delay(SUBMIT_SETTLE_MS)
    const delivered = await this.inspectProcess(agent)
    if (!processIdentityMatches(delivered, expected)) {
      throw new Error('The direct AI CLI process changed while the message was submitted.')
    }
    return {
      ok: true,
      action: 'message-delivered',
      message: 'The message and a separately ordered submit key were delivered to the verified direct AI CLI terminal.',
    }
  }

  async interrupt(agent: RuntimeAgent, expected: DirectTerminalIdentity): Promise<ActionResult> {
    const processIdentity = await this.inspectProcess(agent)
    if (!processIdentityMatches(processIdentity, expected)) {
      throw new Error('The direct AI CLI process changed; interrupt was refused.')
    }
    const actual = {
      ...processIdentity,
      windowId: await this.findExactWindow(agent.id, processIdentity),
    }
    if (!sameDirectTerminalIdentity(actual, expected)) {
      throw new Error('The direct AI CLI process or terminal window changed; interrupt was refused.')
    }
    this.cachedIdentities.set(agent.id, actual)
    await this.runner.exec('xdotool', [
      'windowactivate', '--sync', actual.windowId,
      'key', '--window', actual.windowId, '--clearmodifiers', 'ctrl+c',
    ], { timeout: 3_000, maxBuffer: 64_000 })
    const rechecked = await this.inspectProcess(agent)
    if (!processIdentityMatches(rechecked, expected)) {
      throw new Error('The direct AI CLI process changed while interrupt was delivered.')
    }
    return { ok: true, action: 'interrupted', message: 'Interrupt was sent to the verified direct AI CLI terminal.' }
  }

  async sendKey(
    agent: RuntimeAgent,
    expected: DirectTerminalIdentity,
    key: RemoteTerminalKey,
  ): Promise<ActionResult> {
    const processIdentity = await this.inspectProcess(agent)
    if (!processIdentityMatches(processIdentity, expected)) {
      throw new Error('The direct AI CLI process changed; terminal key input was refused.')
    }
    const actual = {
      ...processIdentity,
      windowId: await this.findExactWindow(agent.id, processIdentity),
    }
    if (!sameDirectTerminalIdentity(actual, expected)) {
      throw new Error('The direct AI CLI process or terminal window changed; terminal key input was refused.')
    }
    this.cachedIdentities.set(agent.id, actual)
    await this.runner.exec('xdotool', [
      'windowactivate', '--sync', actual.windowId,
      'key', '--window', actual.windowId, '--clearmodifiers', xdotoolKey(key),
    ], { timeout: 3_000, maxBuffer: 64_000 })
    const rechecked = await this.inspectProcess(agent)
    if (!processIdentityMatches(rechecked, expected)) {
      throw new Error('The direct AI CLI process changed while the terminal key was delivered.')
    }
    return { ok: true, action: 'key-delivered', message: 'The key was sent to the verified direct AI CLI terminal.' }
  }

  async toggleHistory(agent: RuntimeAgent, expected: DirectTerminalIdentity): Promise<ActionResult> {
    const processIdentity = await this.inspectProcess(agent)
    if (!processIdentityMatches(processIdentity, expected)) {
      throw new Error('The direct AI CLI process changed; history toggle was refused.')
    }
    const actual = {
      ...processIdentity,
      windowId: await this.findExactWindow(agent.id, processIdentity),
    }
    if (!sameDirectTerminalIdentity(actual, expected)) {
      throw new Error('The direct AI CLI process or terminal window changed; history toggle was refused.')
    }
    this.cachedIdentities.set(agent.id, actual)
    await this.runner.exec('xdotool', [
      'windowactivate', '--sync', actual.windowId,
      'key', '--window', actual.windowId, '--clearmodifiers', 'ctrl+t',
    ], { timeout: 3_000, maxBuffer: 64_000 })
    const rechecked = await this.inspectProcess(agent)
    if (!processIdentityMatches(rechecked, expected)) {
      throw new Error('The direct AI CLI process changed while history was toggled.')
    }
    return { ok: true, action: 'history-toggled', message: 'Ctrl+T was sent to the verified direct AI CLI terminal.' }
  }

  async captureSafeOutput(agent: RuntimeAgent, expected: DirectTerminalIdentity): Promise<string> {
    const actual = await this.inspectProcess(agent)
    if (!processIdentityMatches(actual, expected)) {
      throw new Error('The direct AI CLI process changed; its status frame was refused.')
    }
    return frameForAgent(agent)
  }

  private async inspectProcess(
    agent: RuntimeAgent,
  ): Promise<Omit<DirectTerminalIdentity, 'windowId'>> {
    if (process.platform !== 'linux' || !this.environment.DISPLAY) {
      throw new Error('Direct terminal control requires an active X11 desktop session.')
    }
    if (!isAiCliKind(agent.kind) || !Number.isSafeInteger(agent.pid) || !agent.pid || agent.pid <= 1) {
      throw new Error('A supported running AI CLI process is required for direct terminal control.')
    }
    const pid = agent.pid
    const terminal = await this.findTerminal(pid)
    if (!terminal) throw new Error('The direct AI CLI has no interactive terminal device.')
    const [stat, commandValue, commandLineValue, workingDirectory] = await Promise.all([
      this.runner.readFile(`/proc/${pid}/stat`),
      this.runner.readFile(`/proc/${pid}/comm`),
      this.runner.readFile(`/proc/${pid}/cmdline`),
      this.runner.readlink(`/proc/${pid}/cwd`),
    ])
    const command = path.basename(commandValue.trim())
    const commandLine = commandLineValue.replace(/\0/g, ' ').trim()
    const detected = classifyProcess(command, commandLine, terminal.slice('/dev/'.length))
    if (detected !== agent.kind) {
      throw new Error('The direct terminal foreground process is not the configured AI CLI.')
    }
    return {
      pid,
      startTime: parseStartTime(stat),
      command,
      commandLineHash: createHash('sha256').update(commandLine).digest('hex'),
      terminal,
      workingDirectory: path.resolve(workingDirectory),
    }
  }

  private async findTerminal(pid: number): Promise<string | null> {
    for (const descriptor of [0, 1, 2]) {
      try {
        const terminal = interactiveTerminal(await this.runner.readlink(`/proc/${pid}/fd/${descriptor}`))
        if (terminal) return terminal
      } catch {
        // Some providers redirect stdout/stderr; stdin normally remains the PTY.
      }
    }
    return null
  }

  private async findExactWindow(
    agentId: string,
    expected: Omit<DirectTerminalIdentity, 'windowId'>,
  ): Promise<string> {
    const digest = createHash('sha256').update(agentId).digest('hex').slice(0, 16)
    const title = `Agent Console Remote · ${digest} · ${randomUUID().slice(0, 12)}`
    const originalWindows = parseWindows((await this.runner.exec('wmctrl', ['-l'], {
      timeout: 1_500,
      maxBuffer: 512_000,
    })).stdout)
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const current = await this.inspectProcessForExpected(expected)
      if (!processIdentityMatches(current, { ...expected, windowId: '' })) {
        throw new Error('The direct AI CLI process changed before its window could be identified.')
      }
      await this.runner.appendFile(expected.terminal, `\u001b]0;${title}\u0007`)
      await this.runner.delay(45)
      const windows = parseWindows((await this.runner.exec('wmctrl', ['-l'], {
        timeout: 1_500,
        maxBuffer: 512_000,
      })).stdout).filter((window) => window.title === title)
      if (windows.length === 1) {
        const windowId = windows[0].id
        const originalTitle = safeWindowTitle(originalWindows.find((window) => window.id === windowId)?.title)
        if (originalTitle != null) {
          await this.runner.appendFile(expected.terminal, `\u001b]0;${originalTitle}\u0007`)
        }
        return windowId
      }
      if (windows.length > 1) throw new Error('More than one terminal window matched the direct AI CLI identity probe.')
    }
    throw new Error('The exact desktop window for the direct AI CLI could not be identified.')
  }

  private async windowStillExists(windowId: string): Promise<boolean> {
    try {
      return parseWindows((await this.runner.exec('wmctrl', ['-l'], {
        timeout: 1_500,
        maxBuffer: 512_000,
      })).stdout).some((window) => window.id === windowId)
    } catch {
      return false
    }
  }

  private async inspectProcessForExpected(
    expected: Omit<DirectTerminalIdentity, 'windowId'>,
  ): Promise<Omit<DirectTerminalIdentity, 'windowId'>> {
    const [stat, commandValue, commandLineValue, workingDirectory] = await Promise.all([
      this.runner.readFile(`/proc/${expected.pid}/stat`),
      this.runner.readFile(`/proc/${expected.pid}/comm`),
      this.runner.readFile(`/proc/${expected.pid}/cmdline`),
      this.runner.readlink(`/proc/${expected.pid}/cwd`),
    ])
    const terminal = await this.findTerminal(expected.pid)
    if (!terminal) throw new Error('The direct AI CLI terminal is no longer interactive.')
    const command = path.basename(commandValue.trim())
    const commandLine = commandLineValue.replace(/\0/g, ' ').trim()
    return {
      pid: expected.pid,
      startTime: parseStartTime(stat),
      command,
      commandLineHash: createHash('sha256').update(commandLine).digest('hex'),
      terminal,
      workingDirectory: path.resolve(workingDirectory),
    }
  }
}
