import { describe, expect, it } from 'vitest'
import type { ProcessInfo, RuntimeAgent } from '../shared/types'
import { classifyProcess, inferStatus } from '../core/services/classification'
import { buildDiscovered, extractProcessKeywords, parsePsOutput, parseTmuxOutput } from '../core/services/process-monitor'

const processInfo = (overrides: Partial<ProcessInfo> = {}): ProcessInfo => ({
  pid: 1200,
  ppid: 1100,
  cpu: 0.1,
  memory: 1.2,
  runtimeSeconds: 80,
  processState: 'S+',
  tty: 'pts/2',
  command: 'codex',
  args: 'codex',
  cwd: '/tmp/project',
  kind: 'codex',
  ...overrides,
})

describe('process classification', () => {
  it('identifies the supported runtime families', () => {
    expect(classifyProcess('codex', 'codex --full-auto')).toBe('codex')
    expect(classifyProcess('claude', 'claude --resume 019fe14c-e23f-7000-8000-000000000001')).toBe('claude')
    expect(classifyProcess('claude.exe', '/opt/@anthropic-ai/claude-code/cli.js')).toBe('claude')
    expect(classifyProcess('agy', 'agy --continue')).toBe('antigravity')
    expect(classifyProcess('gemini', 'gemini --resume latest')).toBe('antigravity')
    expect(classifyProcess('node', '/usr/lib/node_modules/@google/gemini-cli/dist/index.js')).toBe('antigravity')
    expect(classifyProcess('antigravity', 'antigravity --type=renderer')).toBeNull()
    expect(classifyProcess('language_server', 'language_server --override_ide_name antigravity')).toBeNull()
    expect(classifyProcess('node', 'node /repo/node_modules/vite/bin/vite.js')).toBe('backend')
    expect(classifyProcess('python3', 'python3 worker.py')).toBe('worker')
    expect(classifyProcess('python3', 'python3 analysis.py')).toBe('python')
    expect(classifyProcess('node', 'node index.js')).toBe('node')
    expect(classifyProcess('kitty', 'kitty')).toBe('terminal')
  })

  it('does not rediscover Agent Console itself', () => {
    expect(classifyProcess('electron', '/repo/agent-console/dist/electron/main.js')).toBeNull()
  })

  it('includes ordinary interactive terminal work without classifying background services', () => {
    expect(classifyProcess('bash', '-bash', 'pts/4')).toBe('terminal')
    expect(classifyProcess('nvim', 'nvim README.md', 'pts/4')).toBe('process')
    expect(classifyProcess('nvim', 'nvim README.md', '?')).toBeNull()
  })

  it('extracts concise Chinese and English process keywords', () => {
    expect(extractProcessKeywords('agent-console', '销售数据看板', 'npm run customer-sync --watch')).toEqual([
      'agent-console',
      '销售数据看板',
      'npm',
      'customer-sync',
      'customer',
      'sync',
      'watch',
    ])
  })
})

describe('status inference', () => {
  it('handles offline, waiting, thinking, errors, and active processes', () => {
    expect(inferStatus(null, '', 'codex')).toBe('offline')
    expect(inferStatus(processInfo(), 'Waiting for user approval', 'codex')).toBe('waiting')
    expect(inferStatus(processInfo(), 'Thinking about the next patch', 'codex')).toBe('thinking')
    expect(inferStatus(processInfo(), 'fatal: could not connect', 'codex')).toBe('error')
    expect(inferStatus(processInfo({ processState: 'R+', cpu: 22 }), '', 'codex')).toBe('running')
    expect(inferStatus(processInfo(), 'shell ready', 'codex')).toBe('idle')
  })

  it('keeps a structured active AI CLI task running even while its process is sleeping', () => {
    const sleepingCodex = processInfo({ processState: 'Sl+', cpu: 0.1 })
    expect(inferStatus(sleepingCodex, '', 'codex', null, 0, true)).toBe('running')
    expect(inferStatus(sleepingCodex, 'Previous task completed successfully', 'codex', null, 0, true)).toBe('running')
    expect(inferStatus(sleepingCodex, '', 'codex', null, 0, false)).toBe('finished')
    expect(inferStatus({ ...sleepingCodex, kind: 'claude' }, '', 'claude', null, 0, true)).toBe('running')
    expect(inferStatus({ ...sleepingCodex, kind: 'antigravity' }, '', 'antigravity', null, 0, true)).toBe('running')
  })

  it('does not let stale pane text, recent tmux activity, or CPU hide a provider completion', () => {
    const apparentlyBusy = processInfo({ processState: 'R+', cpu: 24 })
    const recentActivity = Date.now() / 1_000
    for (const kind of ['codex', 'claude', 'antigravity'] as const) {
      expect(inferStatus(
        { ...apparentlyBusy, kind },
        'Thinking about an earlier tool call and waiting for input',
        kind,
        null,
        recentActivity,
        false,
      )).toBe('finished')
    }
  })

  it('honors a manual override', () => {
    expect(inferStatus(null, '', 'codex', 'finished')).toBe('finished')
  })

  it('recognizes conservative Chinese status signals', () => {
    expect(inferStatus(processInfo(), '正在分析仓库结构', 'codex')).toBe('thinking')
    expect(inferStatus(processInfo(), '等待用户确认后继续', 'codex')).toBe('waiting')
    expect(inferStatus(processInfo(), '任务已完成', 'codex')).toBe('finished')
    expect(inferStatus(processInfo(), '测试失败：无法连接数据库', 'codex')).toBe('error')
    expect(inferStatus(processInfo(), '测试已完成，共 2 个失败', 'codex')).toBe('error')
    expect(inferStatus(processInfo(), '检查完成，当前没有错误', 'codex')).toBe('idle')
    expect(inferStatus(processInfo(), '检查完成，没有发生错误', 'codex')).toBe('idle')
    expect(inferStatus(processInfo(), '尚未全部测试通过', 'codex')).toBe('idle')
    expect(inferStatus(processInfo(), '测试已完成，共 0 个失败', 'codex')).toBe('finished')
  })
})

describe('system output parsers', () => {
  it('parses ps rows with a command line containing spaces', () => {
    const rows = parsePsOutput('  2201  2100  4.2  1.7  367 R+ pts/3 codex codex --full-auto --search\n')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ pid: 2201, ppid: 2100, cpu: 4.2, command: 'codex', kind: 'codex' })
    expect(rows[0].args).toBe('codex --full-auto --search')
  })

  it('marks an unknown command on a TTY as a discoverable regular process', () => {
    const rows = parsePsOutput('  3301  3200  0.2  0.4  99 S+ pts/4 nvim nvim README.md\n')
    expect(rows[0]).toMatchObject({ command: 'nvim', tty: 'pts/4', kind: 'process' })
  })

  it('keeps ordinary terminal work out of AI CLI discovery', () => {
    const shell = processInfo({ pid: 3200, ppid: 3000, command: 'bash', args: 'bash', kind: 'terminal', tty: 'pts/4' })
    const editor = processInfo({ pid: 3300, ppid: 3200, command: 'nvim', args: 'nvim README.md', kind: 'process', tty: 'pts/4' })
    const discovered = buildDiscovered([shell, editor], [], [])
    expect(discovered).toEqual([])
  })

  it('discovers every supported AI CLI inside tmux while skipping non-AI tmux panes', () => {
    const codex = processInfo({ pid: 3300, ppid: 3200, command: 'codex', args: 'codex', kind: 'codex' })
    const claude = processInfo({ pid: 5500, ppid: 5400, command: 'claude', args: 'claude', kind: 'claude' })
    const antigravity = processInfo({ pid: 6600, ppid: 6500, command: 'agy', args: 'agy', kind: 'antigravity' })
    const shell = processInfo({ pid: 4400, ppid: 4300, command: 'bash', args: 'bash', kind: 'terminal' })
    const panes = parseTmuxOutput([
      'ai\tmain\t%1\t3200\tcodex\t/home/user/ai\t1\t0\t1720000000',
      'shell\tmain\t%2\t4300\tbash\t/home/user/shell\t1\t0\t1720000000',
      'review\tmain\t%3\t5400\tclaude\t/home/user/review\t1\t0\t1720000000',
      'build\tmain\t%4\t6500\tagy\t/home/user/build\t1\t0\t1720000000',
    ].join('\n'))
    const discovered = buildDiscovered([codex, claude, antigravity, shell], panes, [])
    expect(discovered).toHaveLength(3)
    expect(discovered).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'codex', tmuxSession: 'ai', pid: 3300 }),
      expect.objectContaining({ kind: 'claude', tmuxSession: 'review', pid: 5500 }),
      expect.objectContaining({ kind: 'antigravity', tmuxSession: 'build', pid: 6600 }),
    ]))
  })

  it('keeps an exec-launched AI CLI pane root instead of mistaking its helper child for the Agent', () => {
    const codex = processInfo({
      pid: 3200, ppid: 3000, command: 'codex', args: 'codex resume --all', kind: 'codex', tty: 'pts/4',
    })
    const helper = processInfo({
      pid: 3300, ppid: 3200, command: 'MainThread', args: 'node ./mcp/server.cjs --stdio', kind: 'process', tty: 'pts/4',
    })
    const panes = parseTmuxOutput(
      'review\tmain\t%1\t3200\tcodex\t/home/user/review\t1\t0\t1720000000',
    )

    expect(buildDiscovered([codex, helper], panes, [])).toEqual([
      expect.objectContaining({ kind: 'codex', tmuxSession: 'review', pid: 3200 }),
    ])
  })

  it('deduplicates linked tmux session aliases by pane identity', () => {
    const codex = processInfo({ pid: 3300, ppid: 3200, command: 'codex', args: 'codex', kind: 'codex' })
    const panes = parseTmuxOutput([
      'codex\tmain\t%1\t3200\tcodex\t/home/user/book\t1\t0\t1720000000',
      'codex-36\tmain\t%1\t3200\tcodex\t/home/user/book\t1\t0\t1720000000',
    ].join('\n'))

    const unconfigured = buildDiscovered([codex], panes, [])
    expect(unconfigured).toHaveLength(1)
    expect(unconfigured[0]).toMatchObject({ tmuxSession: 'codex', pid: 3300 })

    const configured = [{ tmuxSession: 'codex', pid: 3300 } as RuntimeAgent]
    expect(buildDiscovered([codex], panes, configured)).toEqual([])
  })

  it('discovers direct Codex, Claude, and Antigravity CLI processes only', () => {
    const discovered = buildDiscovered([
      processInfo({ pid: 3300, command: 'codex', args: 'codex', kind: 'codex' }),
      processInfo({ pid: 4400, command: 'claude', args: 'claude', kind: 'claude' }),
      processInfo({ pid: 5500, command: 'agy', args: 'agy', kind: 'antigravity' }),
      processInfo({ pid: 6600, command: 'bash', args: 'bash', kind: 'terminal' }),
      processInfo({ pid: 7700, command: 'claude', args: 'claude --print', kind: 'claude', tty: '?' }),
    ], [], [])
    expect(discovered.map((item) => item.kind).sort()).toEqual(['antigravity', 'claude', 'codex'])
    expect(discovered.map((item) => item.name)).toEqual(expect.arrayContaining([
      'Codex · project',
      'Claude · project',
      'Antigravity · project',
    ]))
  })

  it('parses tmux panes', () => {
    const panes = parseTmuxOutput('review\tmain\t%1\t3001\tcodex\t/home/user/review\t1\t0\t1720000000\n')
    expect(panes).toHaveLength(1)
    expect(panes[0]).toMatchObject({ session: 'review', window: 'main', panePid: 3001, active: true, dead: false })
  })
})
