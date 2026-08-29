import { describe, expect, it, vi } from 'vitest'
import {
  DirectTerminalControlAdapter,
  type DirectTerminalCommandRunner,
} from '../core/adapters/direct-terminal-control'
import type { RuntimeAgent } from '../shared/types'

function processStat(startTime = '4242'): string {
  const fields = Array.from({ length: 30 }, () => '0')
  fields[0] = 'S'
  fields[19] = startTime
  return `424 (agy) ${fields.join(' ')}`
}

function agent(overrides: Partial<RuntimeAgent> = {}): RuntimeAgent {
  return {
    id: 'agent-antigravity',
    projectId: 'project-1',
    name: 'Gemini task',
    emoji: '',
    color: '#4477aa',
    kind: 'antigravity',
    terminalTitle: '',
    terminalApp: 'auto',
    tmuxSession: '',
    command: '',
    cwd: '/tmp/project',
    note: '',
    goal: '',
    matchPattern: '',
    logPath: '',
    autoStart: false,
    order: 0,
    pid: 424,
    cpu: 0.3,
    memory: 1,
    runtimeSeconds: 100,
    status: 'running',
    lastUpdated: '2026-08-17T12:00:00.000Z',
    lastOutput: '',
    processName: 'agy',
    processState: 'S',
    terminalOpen: true,
    aiSession: {
      createdAt: '2026-08-17T11:00:00.000Z',
      firstPrompt: 'First prompt',
      latestPrompt: '继续检查手机端。',
      lastCompletedResponse: 'The previous task completed.',
      goal: '',
    },
    ...overrides,
  }
}

function fixture(options: {
  duplicateProbeWindow?: boolean
  command?: 'agy' | 'gemini'
  replaceAfterType?: boolean
} = {}) {
  let startTime = '4242'
  let title = 'Gemini CLI — project'
  const processCommand = options.command ?? 'agy'
  const appended: string[] = []
  const commands: Array<{ file: string; args: string[] }> = []
  const runner: DirectTerminalCommandRunner = {
    exec: vi.fn(async (file, args) => {
      commands.push({ file, args: [...args] })
      if (file === 'xdotool' && args.includes('type') && options.replaceAfterType) startTime = '4243'
      if (file !== 'wmctrl') return { stdout: '' }
      const first = `0xabc  0 office ${title}`
      return {
        stdout: options.duplicateProbeWindow && title.startsWith('Agent Console Remote')
          ? `${first}\n0xdef  0 office ${title}\n`
          : `${first}\n`,
      }
    }),
    readFile: vi.fn(async (filePath) => {
      if (filePath.endsWith('/stat')) return processStat(startTime)
      if (filePath.endsWith('/comm')) return `${processCommand}\n`
      if (filePath.endsWith('/cmdline')) return `${processCommand}\0--continue\0`
      throw new Error(`Unexpected read: ${filePath}`)
    }),
    readlink: vi.fn(async (filePath) => {
      if (filePath.endsWith('/cwd')) return '/tmp/project'
      if (filePath.endsWith('/fd/0')) return '/dev/pts/7'
      throw new Error(`Unexpected link: ${filePath}`)
    }),
    appendFile: vi.fn(async (_filePath, value) => {
      appended.push(value)
      const match = value.match(/^\u001b\]0;(.*)\u0007$/u)
      if (match) title = match[1]
    }),
    delay: vi.fn(async () => undefined),
  }
  return {
    adapter: new DirectTerminalControlAdapter(runner, { DISPLAY: ':99' }),
    commands,
    appended,
    replaceProcess: () => { startTime = '4243' },
  }
}

describe('DirectTerminalControlAdapter', () => {
  it('proves one exact X11 window, restores its title, and sends one bounded line', async () => {
    const context = fixture()
    const runtimeAgent = agent()
    const identity = await context.adapter.inspect(runtimeAgent)
    expect(identity).toMatchObject({
      pid: 424,
      startTime: '4242',
      command: 'agy',
      terminal: '/dev/pts/7',
      workingDirectory: '/tmp/project',
      windowId: '0xabc',
    })
    expect(context.appended.at(-1)).toBe('\u001b]0;Gemini CLI — project\u0007')

    await expect(context.adapter.sendMessage(runtimeAgent, identity, '继续检查。')).resolves.toMatchObject({
      ok: true,
      action: 'message-delivered',
    })
    expect(context.commands.filter((command) => command.file === 'xdotool')).toEqual([
      {
        file: 'xdotool',
        args: [
          'windowactivate', '--sync', '0xabc',
          'type', '--window', '0xabc', '--clearmodifiers', '--delay', '0', '--', '继续检查。',
        ],
      },
      {
        file: 'xdotool',
        args: ['key', '--window', '0xabc', '--clearmodifiers', 'Return'],
      },
    ])
  })

  it('reuses a still-present binding for polling but re-probes before an effect', async () => {
    const context = fixture()
    const runtimeAgent = agent()
    const first = await context.adapter.inspect(runtimeAgent)
    const probesAfterFirstInspection = context.appended.length
    await expect(context.adapter.inspect(runtimeAgent)).resolves.toEqual(first)
    expect(context.appended).toHaveLength(probesAfterFirstInspection)
    await context.adapter.interrupt(runtimeAgent, first)
    expect(context.appended.length).toBeGreaterThan(probesAfterFirstInspection)
    expect(context.commands.find((command) => command.file === 'xdotool')?.args).toEqual([
      'windowactivate', '--sync', '0xabc',
      'key', '--window', '0xabc', '--clearmodifiers', 'ctrl+c',
    ])
  })

  it('sends Ctrl+T only to the re-verified direct terminal window', async () => {
    const context = fixture()
    const runtimeAgent = agent()
    const identity = await context.adapter.inspect(runtimeAgent)
    await expect(context.adapter.toggleHistory(runtimeAgent, identity)).resolves.toMatchObject({
      ok: true,
      action: 'history-toggled',
    })
    expect(context.commands.find((command) => command.file === 'xdotool')?.args).toEqual([
      'windowactivate', '--sync', '0xabc',
      'key', '--window', '0xabc', '--clearmodifiers', 'ctrl+t',
    ])
  })

  it('sends allowlisted mobile keyboard keys only to the re-verified direct window', async () => {
    const context = fixture()
    const runtimeAgent = agent()
    const identity = await context.adapter.inspect(runtimeAgent)
    await expect(context.adapter.sendKey(runtimeAgent, identity, 'tab')).resolves.toMatchObject({ ok: true })
    await expect(context.adapter.sendKey(runtimeAgent, identity, 'enter')).resolves.toMatchObject({ ok: true })
    await expect(context.adapter.sendKey(runtimeAgent, identity, 'ctrl:r')).resolves.toMatchObject({ ok: true })
    const keyCommands = context.commands.filter((command) => command.file === 'xdotool')
    expect(keyCommands[0].args).toEqual([
      'windowactivate', '--sync', '0xabc',
      'key', '--window', '0xabc', '--clearmodifiers', 'Tab',
    ])
    expect(keyCommands[1].args).toEqual([
      'windowactivate', '--sync', '0xabc',
      'key', '--window', '0xabc', '--clearmodifiers', 'Return',
    ])
    expect(keyCommands[2].args).toEqual([
      'windowactivate', '--sync', '0xabc',
      'key', '--window', '0xabc', '--clearmodifiers', 'ctrl+r',
    ])
  })

  it('binds the standalone Google Gemini CLI outside tmux under the Gemini/Antigravity provider', async () => {
    const context = fixture({ command: 'gemini' })
    await expect(context.adapter.inspect(agent({ processName: 'gemini' }))).resolves.toMatchObject({
      command: 'gemini',
      terminal: '/dev/pts/7',
      windowId: '0xabc',
    })
  })

  it('fails closed for multiline input, ambiguous windows, or a replaced process', async () => {
    const multiline = fixture()
    await expect(multiline.adapter.sendMessage(agent(), {
      pid: 424,
      startTime: '4242',
      command: 'agy',
      commandLineHash: 'irrelevant',
      terminal: '/dev/pts/7',
      workingDirectory: '/tmp/project',
      windowId: '0xabc',
    }, 'first\nsecond')).rejects.toThrow('one line')

    const ambiguous = fixture({ duplicateProbeWindow: true })
    await expect(ambiguous.adapter.inspect(agent())).rejects.toThrow('More than one terminal window')

    const replaced = fixture()
    const identity = await replaced.adapter.inspect(agent())
    replaced.replaceProcess()
    await expect(replaced.adapter.sendMessage(agent(), identity, 'continue')).rejects.toThrow('process changed')
    expect(replaced.commands.some((command) => command.file === 'xdotool')).toBe(false)
  })

  it('does not send Return if the direct CLI changes after text entry', async () => {
    const context = fixture({ replaceAfterType: true })
    const runtimeAgent = agent()
    const identity = await context.adapter.inspect(runtimeAgent)
    await expect(context.adapter.sendMessage(runtimeAgent, identity, 'continue')).rejects.toThrow(
      'between text input and submission',
    )
    const xdotool = context.commands.filter((command) => command.file === 'xdotool')
    expect(xdotool).toHaveLength(1)
    expect(xdotool[0].args).toContain('type')
    expect(xdotool[0].args).not.toContain('Return')
  })

  it('exposes only a bounded status/transcript summary when tmux scrollback is unavailable', async () => {
    const context = fixture()
    const runtimeAgent = agent()
    const identity = await context.adapter.inspect(runtimeAgent)
    await expect(context.adapter.captureSafeOutput(runtimeAgent, identity)).resolves.toContain(
      'Without tmux, terminal scrollback cannot be captured safely.',
    )
    await expect(context.adapter.captureSafeOutput(runtimeAgent, identity)).resolves.toContain('继续检查手机端。')
  })
})
