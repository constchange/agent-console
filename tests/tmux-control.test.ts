import { describe, expect, it, vi } from 'vitest'
import { TmuxControlAdapter, type TmuxCommandRunner } from '../core/adapters/tmux-control'

function stat(startTime = '777'): string {
  const beforeStart = [
    'S', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18',
  ]
  return `900 (codex worker) ${beforeStart.join(' ')} ${startTime} 0 0 0`
}

function processStat(
  pid: number,
  command: string,
  values: {
    parentPid: number
    processGroup: number
    session: number
    terminal: number
    foregroundProcessGroup: number
    startTime: string
    state?: string
  },
): string {
  const beforeStart = [
    values.state ?? 'S',
    values.parentPid,
    values.processGroup,
    values.session,
    values.terminal,
    values.foregroundProcessGroup,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    values.startTime,
  ]
  return `${pid} (${command}) ${beforeStart.join(' ')} 0 0 0`
}

function runner(overrides: Partial<TmuxCommandRunner> = {}): TmuxCommandRunner {
  return {
    exec: vi.fn(async (file: string, args: string[]) => {
      if (file === 'tmux' && args[0] === 'list-panes') return { stdout: '%4\t701\tcodex\t0\t0\t0\n' }
      if (file === 'ps' && args.includes('tpgid=')) return { stdout: '900\n' }
      if (file === 'ps' && args.includes('comm=')) return { stdout: 'codex\n' }
      return { stdout: '' }
    }),
    writeStdin: vi.fn(async () => undefined),
    readFile: vi.fn(async (filePath: string) => filePath.endsWith('/cmdline') ? 'codex\0' : stat()),
    delay: vi.fn(async () => undefined),
    ...overrides,
  }
}

describe('TmuxControlAdapter', () => {
  it('binds an actionable pane to the foreground pid and process start time', async () => {
    const fake = runner()
    const adapter = new TmuxControlAdapter(fake)
    await expect(adapter.inspect('codex-main')).resolves.toEqual({
      session: 'codex-main',
      paneId: '%4',
      panePid: 701,
      foregroundPid: 900,
      foregroundStartTime: '777',
      command: 'codex',
      commandLineHash: expect.any(String),
      kind: 'codex',
      paneInMode: false,
      paneInputOff: false,
    })
    const listPanes = vi.mocked(fake.exec).mock.calls.find(([, args]) => args[0] === 'list-panes')
    expect(listPanes?.[1]).toContain('=codex-main:')
    expect(listPanes?.[1]).not.toContain('codex-main')
  })

  it('does not let a short session name resolve to a similarly named session or group', async () => {
    const fake = runner({
      exec: vi.fn(async (file, args) => {
        if (file === 'tmux' && args[0] === 'list-panes') {
          return args[2] === '=codex:'
            ? { stdout: '%1\t701\tcodex\t0\t0\t0\n' }
            : { stdout: '%9\t709\tcodex\t0\t0\t0\n' }
        }
        if (file === 'ps' && args.includes('tpgid=')) return { stdout: '900\n' }
        if (file === 'ps' && args.includes('comm=')) return { stdout: 'codex\n' }
        return { stdout: '' }
      }),
    })
    const adapter = new TmuxControlAdapter(fake)
    await expect(adapter.inspect('codex')).resolves.toMatchObject({ session: 'codex', paneId: '%1', panePid: 701 })
  })

  it('refuses a session with multiple panes', async () => {
    const adapter = new TmuxControlAdapter(runner({
      exec: vi.fn(async () => ({ stdout: '%4\t701\tcodex\t0\t0\t0\n%5\t702\tcodex\t0\t0\t0\n' })),
    }))
    await expect(adapter.inspect('codex-main')).rejects.toThrow('exactly one pane')
  })

  it('refuses a pane that has returned to a shell', async () => {
    const adapter = new TmuxControlAdapter(runner({
      exec: vi.fn(async (file, args) => {
        if (file === 'tmux' && args[0] === 'list-panes') return { stdout: '%4\t701\tbash\t0\t0\t0\n' }
        return { stdout: '' }
      }),
    }))
    await expect(adapter.inspect('codex-main')).rejects.toThrow('foreground AI CLI process could not be identified')
  })

  it('accepts Claude, Antigravity and Gemini as supported AI CLI foreground processes', async () => {
    for (const command of ['claude', 'agy', 'gemini']) {
      const adapter = new TmuxControlAdapter(runner({
        exec: vi.fn(async (file, args) => {
          if (file === 'tmux' && args[0] === 'list-panes') return { stdout: `%4\t701\t${command}\t0\t0\t0\n` }
          if (file === 'ps' && args.includes('tpgid=')) return { stdout: '900\n' }
          if (file === 'ps' && args.includes('comm=')) return { stdout: `${command}\n` }
          return { stdout: '' }
        }),
      }))
      await expect(adapter.inspect(`${command}-main`)).resolves.toMatchObject({ command })
    }
  })

  it('recognizes a Gemini CLI whose foreground executable is the Node runtime', async () => {
    const adapter = new TmuxControlAdapter(runner({
      exec: vi.fn(async (file, args) => {
        if (file === 'tmux' && args[0] === 'list-panes') return { stdout: '%4\t701\tnode\t0\t0\t0\n' }
        if (file === 'ps' && args.includes('tpgid=')) return { stdout: '900\n' }
        if (file === 'ps' && args.includes('comm=')) return { stdout: 'node\n' }
        return { stdout: '' }
      }),
      readFile: vi.fn(async (filePath) => filePath.endsWith('/cmdline')
        ? '/usr/bin/node\0/home/user/.npm/lib/node_modules/@google/gemini-cli/dist/index.js\0'
        : stat()),
    }))

    await expect(adapter.inspect('gemini-main', 'antigravity')).resolves.toMatchObject({ command: 'node', kind: 'antigravity' })
    await expect(adapter.inspect('gemini-main', 'claude')).rejects.toThrow('expected AI CLI')
  })

  it('safely binds the one provider child left below a legacy Agent Console shell wrapper', async () => {
    const wrapperStat = processStat(701, 'bash', {
      parentPid: 70,
      processGroup: 701,
      session: 701,
      terminal: 34875,
      foregroundProcessGroup: 701,
      startTime: '7000',
    })
    const providerStat = processStat(900, 'codex', {
      parentPid: 701,
      processGroup: 701,
      session: 701,
      terminal: 34875,
      foregroundProcessGroup: 701,
      startTime: '9000',
    })
    const fake = runner({
      exec: vi.fn(async (file, args) => {
        if (file === 'tmux' && args[0] === 'list-panes') return { stdout: '%4\t701\tbash\t0\t0\t0\n' }
        if (file === 'ps' && args.includes('tpgid=')) return { stdout: '701\n' }
        if (file === 'ps' && args.includes('--ppid')) return { stdout: '900 701 codex codex\n' }
        if (file === 'ps' && args.includes('comm=')) return { stdout: args.includes('900') ? 'codex\n' : 'bash\n' }
        return { stdout: '' }
      }),
      readFile: vi.fn(async (filePath) => {
        if (filePath === '/proc/701/stat') return wrapperStat
        if (filePath === '/proc/701/cmdline') return '/bin/bash\0-lc\0codex; exec /bin/bash\0'
        if (filePath === '/proc/900/stat') return providerStat
        if (filePath === '/proc/900/cmdline') return 'codex\0'
        throw new Error(`unexpected read: ${filePath}`)
      }),
    })

    await expect(new TmuxControlAdapter(fake).inspect('legacy-created', 'codex')).resolves.toMatchObject({
      panePid: 701,
      foregroundPid: 900,
      foregroundStartTime: '9000',
      command: 'codex',
      kind: 'codex',
    })
  })

  it('keeps a legacy shell wrapper read-only when more than one provider child is plausible', async () => {
    const wrapperStat = processStat(701, 'bash', {
      parentPid: 70,
      processGroup: 701,
      session: 701,
      terminal: 34875,
      foregroundProcessGroup: 701,
      startTime: '7000',
    })
    const providerStat = (pid: number) => processStat(pid, 'codex', {
      parentPid: 701,
      processGroup: 701,
      session: 701,
      terminal: 34875,
      foregroundProcessGroup: 701,
      startTime: String(pid * 10),
    })
    const fake = runner({
      exec: vi.fn(async (file, args) => {
        if (file === 'tmux' && args[0] === 'list-panes') return { stdout: '%4\t701\tbash\t0\t0\t0\n' }
        if (file === 'ps' && args.includes('tpgid=')) return { stdout: '701\n' }
        if (file === 'ps' && args.includes('--ppid')) return { stdout: '900 701 codex codex\n901 701 codex codex\n' }
        if (file === 'ps' && args.includes('comm=')) return { stdout: args.includes('701') ? 'bash\n' : 'codex\n' }
        return { stdout: '' }
      }),
      readFile: vi.fn(async (filePath) => {
        if (filePath === '/proc/701/stat') return wrapperStat
        if (filePath === '/proc/701/cmdline') return '/bin/bash\0-lc\0codex\0'
        if (filePath === '/proc/900/stat') return providerStat(900)
        if (filePath === '/proc/901/stat') return providerStat(901)
        if (filePath.endsWith('/cmdline')) return 'codex\0'
        throw new Error(`unexpected read: ${filePath}`)
      }),
    })

    await expect(new TmuxControlAdapter(fake).inspect('ambiguous-legacy', 'codex'))
      .rejects.toThrow('not the expected AI CLI')
  })

  it('loads message bytes through stdin instead of placing them in a shell command', async () => {
    const fake = runner()
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    const result = await adapter.sendMessage('codex-main', identity, 'please inspect $(touch /tmp/nope)', 'req-1')
    expect(result.ok).toBe(true)
    expect(fake.writeStdin).toHaveBeenCalledWith(
      'tmux',
      ['load-buffer', '-b', 'agent-console-req-1', '-'],
      'please inspect $(touch /tmp/nope)',
      { timeout: 2500 },
    )
    expect(fake.exec).toHaveBeenCalledWith(
      'tmux',
      ['paste-buffer', '-p', '-r', '-b', 'agent-console-req-1', '-t', '%4', '-d'],
      { timeout: 2500 },
    )
    expect(fake.delay).toHaveBeenCalledWith(222)
    expect(fake.exec).toHaveBeenCalledWith(
      'tmux',
      ['send-keys', '-t', '%4', 'Enter'],
      { timeout: 1500 },
    )
    const effectCalls = vi.mocked(fake.exec).mock.calls.filter(([file, args]) => (
      file === 'tmux' && ['paste-buffer', 'send-keys'].includes(args[0])
    ))
    expect(effectCalls.map(([, args]) => args[0])).toEqual(['paste-buffer', 'send-keys'])
  })

  it('preserves a multiline prompt as one bracketed paste followed by one submit key', async () => {
    const fake = runner()
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    const prompt = '先检查第一部分。\n\n然后修改第二部分，并保留原有测试。'

    await expect(adapter.sendMessage('codex-main', identity, prompt, 'req-multiline')).resolves.toMatchObject({ ok: true })
    expect(fake.writeStdin).toHaveBeenCalledWith(
      'tmux',
      ['load-buffer', '-b', 'agent-console-req-multiline', '-'],
      prompt,
      { timeout: 2500 },
    )
    const deliveries = vi.mocked(fake.exec).mock.calls.filter(([file, args]) => (
      file === 'tmux' && ['paste-buffer', 'send-keys'].includes(args[0])
    ))
    expect(deliveries).toEqual([
      ['tmux', ['paste-buffer', '-p', '-r', '-b', 'agent-console-req-multiline', '-t', '%4', '-d'], { timeout: 2500 }],
      ['tmux', ['send-keys', '-t', '%4', 'Enter'], { timeout: 1500 }],
    ])
  })

  it('leaves tmux copy mode before paste so input reaches the AI CLI', async () => {
    let inMode = true
    const fake = runner({
      exec: vi.fn(async (file, args) => {
        if (file === 'tmux' && args[0] === 'list-panes') {
          return { stdout: `%4\t701\tagy\t0\t${inMode ? '1' : '0'}\t0\n` }
        }
        if (file === 'tmux' && args[0] === 'send-keys' && args.includes('-X')) {
          inMode = false
          return { stdout: '' }
        }
        if (file === 'ps' && args.includes('tpgid=')) return { stdout: '900\n' }
        if (file === 'ps' && args.includes('comm=')) return { stdout: 'agy\n' }
        return { stdout: '' }
      }),
      readFile: vi.fn(async (filePath) => filePath.endsWith('/cmdline') ? 'agy\0' : stat()),
    })
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('agy-main')
    await expect(adapter.sendMessage('agy-main', identity, '继续', 'req-copy-mode')).resolves.toMatchObject({ ok: true })
    const effects = vi.mocked(fake.exec).mock.calls.filter(([file, args]) => (
      file === 'tmux' && ['paste-buffer', 'send-keys'].includes(args[0])
    ))
    expect(effects.map(([, args]) => args)).toEqual([
      ['send-keys', '-X', '-t', '%4', 'cancel'],
      ['paste-buffer', '-p', '-r', '-b', 'agent-console-req-copy-mode', '-t', '%4', '-d'],
      ['send-keys', '-t', '%4', 'Enter'],
    ])
    expect(fake.delay).toHaveBeenCalledWith(40)
  })

  it('refuses to submit after paste if the foreground process changes during the settle interval', async () => {
    let statReads = 0
    const fake = runner({
      readFile: vi.fn(async (filePath) => filePath.endsWith('/cmdline')
        ? 'codex\0'
        : stat(++statReads < 4 ? '777' : '778')),
    })
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    await expect(adapter.sendMessage('codex-main', identity, 'hello', 'req-race')).rejects.toThrow('between paste and submit')
    expect(fake.exec).toHaveBeenCalledWith(
      'tmux',
      ['paste-buffer', '-p', '-r', '-b', 'agent-console-req-race', '-t', '%4', '-d'],
      { timeout: 2500 },
    )
    expect(vi.mocked(fake.exec).mock.calls.some(([file, args]) => (
      file === 'tmux' && args[0] === 'send-keys' && !args.includes('-X')
    ))).toBe(false)
  })

  it('refuses a tmux pane whose input was explicitly disabled', async () => {
    const fake = runner({
      exec: vi.fn(async (file, args) => {
        if (file === 'tmux' && args[0] === 'list-panes') return { stdout: '%4\t701\tcodex\t0\t0\t1\n' }
        if (file === 'ps' && args.includes('tpgid=')) return { stdout: '900\n' }
        if (file === 'ps' && args.includes('comm=')) return { stdout: 'codex\n' }
        return { stdout: '' }
      }),
    })
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    await expect(adapter.sendMessage('codex-main', identity, 'hello', 'req-input-off')).rejects.toThrow('input disabled')
    expect(fake.writeStdin).not.toHaveBeenCalled()
  })

  it('refuses delivery when the foreground pid start time changes', async () => {
    let reads = 0
    const fake = runner({
      readFile: vi.fn(async (filePath) => filePath.endsWith('/cmdline') ? 'codex\0' : stat(String(++reads))),
    })
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    await expect(adapter.sendMessage('codex-main', identity, 'hello', 'req-2')).rejects.toThrow('process changed')
    expect(fake.writeStdin).not.toHaveBeenCalled()
  })

  it('rejects control characters and oversized messages before invoking tmux', async () => {
    const fake = runner()
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    await expect(adapter.sendMessage('codex-main', identity, 'bad\u0000text', 'req-3')).rejects.toThrow('control characters')
    await expect(adapter.sendMessage('codex-main', identity, 'x'.repeat(9_000), 'req-4')).rejects.toThrow('8 KiB')
    expect(fake.writeStdin).not.toHaveBeenCalled()
  })

  it('refuses a terminal frame when the process identity changes during capture', async () => {
    let reads = 0
    const fake = runner({
      readFile: vi.fn(async (filePath) => filePath.endsWith('/cmdline')
        ? 'codex\0'
        : stat(++reads < 3 ? '777' : '778')),
    })
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    await expect(adapter.captureSafeOutput('codex-main', identity)).rejects.toThrow('changed while output was captured')
  })

  it('returns a stable sanitized terminal frame', async () => {
    const fake = runner({
      exec: vi.fn(async (file, args) => {
        if (file === 'tmux' && args[0] === 'list-panes') return { stdout: '%4\t701\tcodex\t0\t0\t0\n' }
        if (file === 'tmux' && args[0] === 'capture-pane') return { stdout: '\u001b[31mhello\u001b[0m\r\n' }
        if (file === 'ps' && args.includes('tpgid=')) return { stdout: '900\n' }
        if (file === 'ps' && args.includes('comm=')) return { stdout: 'codex\n' }
        return { stdout: '' }
      }),
    })
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    await expect(adapter.captureSafeOutput('codex-main', identity)).resolves.toBe('hello\n')
  })

  it('toggles the verified pane history with Ctrl+T and rechecks process identity', async () => {
    const fake = runner()
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    await expect(adapter.toggleHistory('codex-main', identity)).resolves.toMatchObject({
      ok: true,
      action: 'history-toggled',
    })
    expect(fake.exec).toHaveBeenCalledWith(
      'tmux',
      ['send-keys', '-t', '%4', 'C-t'],
      { timeout: 1500 },
    )
    expect(vi.mocked(fake.exec).mock.calls.filter(([, args]) => args[0] === 'list-panes')).toHaveLength(3)
  })

  it('sends Tab, Enter, Esc and a Ctrl chord as exact bytes to the re-verified pane', async () => {
    const fake = runner()
    const adapter = new TmuxControlAdapter(fake)
    const identity = await adapter.inspect('codex-main')
    await expect(adapter.sendKey('codex-main', identity, 'tab')).resolves.toMatchObject({ ok: true })
    await expect(adapter.sendKey('codex-main', identity, 'enter')).resolves.toMatchObject({ ok: true })
    await expect(adapter.sendKey('codex-main', identity, 'escape')).resolves.toMatchObject({ ok: true })
    await expect(adapter.sendKey('codex-main', identity, 'ctrl:c')).resolves.toMatchObject({ ok: true })
    expect(fake.exec).toHaveBeenCalledWith(
      'tmux', ['send-keys', '-H', '-t', '%4', '09'], { timeout: 1500 },
    )
    expect(fake.exec).toHaveBeenCalledWith(
      'tmux', ['send-keys', '-H', '-t', '%4', '0d'], { timeout: 1500 },
    )
    expect(fake.exec).toHaveBeenCalledWith(
      'tmux', ['send-keys', '-H', '-t', '%4', '1b'], { timeout: 1500 },
    )
    expect(fake.exec).toHaveBeenCalledWith(
      'tmux', ['send-keys', '-H', '-t', '%4', '03'], { timeout: 1500 },
    )
  })
})
