import { promises as fs } from 'node:fs'
import type { Dirent } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AgentConfig } from '../../shared/types'

const MAX_HEAD_BYTES = 1024 * 1024
const MAX_HISTORY_FILES = 10_000
const SESSION_ID_PATTERN = /^[a-f0-9-]{16,64}$/i
const SYNTHETIC_CONTEXT_BLOCK = /<(environment_context|permissions|permissions_instructions|collaboration_mode|apps_instructions|plugins_instructions|skills_instructions|system-reminder)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi

type RecoveryProvider = Extract<AgentConfig['kind'], 'codex' | 'claude' | 'antigravity'>

interface HistoricalSessionCandidate {
  provider: RecoveryProvider
  sessionId: string
  searchText: string
  cwd: string
  createdAt: number
  modifiedAt: number
}

export interface HistoricalSessionRecovery {
  provider: RecoveryProvider
  sessionId: string
  matchedBy: 'local-history'
}

export interface SessionRecoveryResolverOptions {
  codexSessionRoots?: string[]
  codexStateDatabasePath?: string
  claudeProjectsRoot?: string
  antigravityBrainRoot?: string
  cacheMilliseconds?: number
}

export interface SessionRecoveryEvidence {
  firstSeenAt?: string | null
  lastSeenAt?: string | null
  excludedSessionIds?: ReadonlySet<string>
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function normalizedText(value: string): string {
  return value
    .replace(SYNTHETIC_CONTEXT_BLOCK, ' ')
    .replace(/<\/?[a-zA-Z][^>]{0,160}>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function comparableText(value: string): string {
  return normalizedText(value).toLocaleLowerCase()
}

function contentText(value: unknown): string {
  if (typeof value === 'string') return normalizedText(value)
  if (!Array.isArray(value)) return ''
  return normalizedText(value.map((entry) => {
    const item = objectValue(entry)
    if (!item || item.type === 'tool_result') return ''
    if (typeof item.input_text === 'string') return item.input_text
    if (typeof item.output_text === 'string') return item.output_text
    if (typeof item.text === 'string') return item.text
    return ''
  }).join(' '))
}

function validSessionId(value: unknown): string | null {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value)
    ? value.toLowerCase()
    : null
}

function isInside(candidate: string, root: string): boolean {
  return candidate.startsWith(`${root}${path.sep}`)
}

async function readHead(filePath: string): Promise<{ text: string; modifiedAt: number } | null> {
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const stats = await handle.stat()
    if (!stats.isFile()) return null
    const length = Math.min(MAX_HEAD_BYTES, stats.size)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, 0)
    let text = buffer.toString('utf8')
    if (stats.size > length) {
      const lastBreak = text.lastIndexOf('\n')
      text = lastBreak >= 0 ? text.slice(0, lastBreak + 1) : ''
    }
    return { text, modifiedAt: stats.mtimeMs }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

async function historyFiles(
  roots: string[],
  accept: (filePath: string) => boolean,
): Promise<string[]> {
  const files: string[] = []
  const directories = roots.map((root) => path.resolve(root))
  while (directories.length > 0 && files.length < MAX_HISTORY_FILES) {
    const directory = directories.pop()!
    let entries: Dirent[]
    try {
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const target = path.join(directory, entry.name)
      if (entry.isDirectory()) directories.push(target)
      else if (entry.isFile() && accept(target)) files.push(target)
      if (files.length >= MAX_HISTORY_FILES) break
    }
  }
  return files
}

function codexCandidate(text: string, modifiedAt: number): HistoricalSessionCandidate | null {
  let sessionId: string | null = null
  let cwd = ''
  let firstPrompt = ''
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let record: Record<string, unknown> | null = null
    try {
      record = objectValue(JSON.parse(line))
    } catch {
      continue
    }
    if (!record) continue
    const payload = objectValue(record.payload)
    if (!payload) continue
    if (record.type === 'session_meta') {
      sessionId ??= validSessionId(payload.id) ?? validSessionId(payload.session_id)
      if (!cwd && typeof payload.cwd === 'string') cwd = path.resolve(payload.cwd)
      continue
    }
    if (firstPrompt || record.type !== 'response_item' || payload.type !== 'message' || payload.role !== 'user') continue
    const prompt = contentText(payload.content ?? payload.text)
    if (prompt) firstPrompt = prompt.slice(0, 8_192)
  }
  return sessionId && firstPrompt
    ? { provider: 'codex', sessionId, searchText: firstPrompt, cwd, createdAt: 0, modifiedAt }
    : null
}

function claudeCandidate(
  filePath: string,
  text: string,
  modifiedAt: number,
): HistoricalSessionCandidate | null {
  let sessionId = validSessionId(path.basename(filePath, '.jsonl'))
  let cwd = ''
  let firstPrompt = ''
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let record: Record<string, unknown> | null = null
    try {
      record = objectValue(JSON.parse(line))
    } catch {
      continue
    }
    if (!record) continue
    sessionId ??= validSessionId(record.sessionId)
    if (!cwd && typeof record.cwd === 'string') cwd = path.resolve(record.cwd)
    if (firstPrompt || record.type !== 'user' || record.isMeta === true) continue
    const message = objectValue(record.message)
    if (message?.role !== 'user') continue
    const prompt = contentText(message.content)
    if (prompt) firstPrompt = prompt.slice(0, 8_192)
  }
  return sessionId && firstPrompt
    ? { provider: 'claude', sessionId, searchText: firstPrompt, cwd, createdAt: 0, modifiedAt }
    : null
}

function antigravityCandidate(
  filePath: string,
  brainRoot: string,
  text: string,
  modifiedAt: number,
): HistoricalSessionCandidate | null {
  const relative = path.relative(brainRoot, filePath)
  const sessionId = validSessionId(relative.split(path.sep)[0])
  if (!sessionId) return null
  let cwd = ''
  let firstPrompt = ''
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let record: Record<string, unknown> | null = null
    try {
      record = objectValue(JSON.parse(line))
    } catch {
      continue
    }
    if (!record) continue
    if (!cwd && typeof record.cwd === 'string') cwd = path.resolve(record.cwd)
    if (firstPrompt || record.type !== 'USER_INPUT' || record.source !== 'USER_EXPLICIT') continue
    const prompt = typeof record.content === 'string' ? normalizedText(record.content) : ''
    if (prompt) firstPrompt = prompt.slice(0, 8_192)
  }
  return firstPrompt
    ? { provider: 'antigravity', sessionId, searchText: firstPrompt, cwd, createdAt: 0, modifiedAt }
    : null
}

function longestCommonSubstring(left: string, right: string): number {
  if (!left || !right) return 0
  const previous = new Uint16Array(right.length + 1)
  let longest = 0
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = 0
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const saved = previous[rightIndex]
      if (left[leftIndex - 1] === right[rightIndex - 1]) {
        previous[rightIndex] = diagonal + 1
        longest = Math.max(longest, previous[rightIndex])
      } else {
        previous[rightIndex] = 0
      }
      diagonal = saved
    }
  }
  return longest
}

function semanticNameScore(name: string, haystack: string): number {
  let score = 0
  const latinTokens = new Set(name.match(/[a-z][a-z0-9_.-]{2,}/g) ?? [])
  for (const token of latinTokens) {
    if (token === 'codex' || token === 'claude' || token === 'antigravity') continue
    if (haystack.includes(token)) score += 12
  }
  const haystackHan = haystack.replace(/[^\p{Script=Han}]/gu, '')
  for (const run of name.match(/[\p{Script=Han}]{2,}/gu) ?? []) {
    const commonLength = longestCommonSubstring(run, haystackHan)
    if (commonLength >= 6) score += 34
    else if (commonLength === 5) score += 28
    else if (commonLength === 4) score += 21
    else if (commonLength === 3) score += 12
    else if (commonLength === 2) score += 5
    const agentBigrams = new Set(Array.from({ length: Math.max(0, run.length - 1) }, (_, index) => run.slice(index, index + 2)))
    let sharedBigrams = 0
    for (const bigram of agentBigrams) if (haystackHan.includes(bigram)) sharedBigrams += 1
    score += Math.min(12, sharedBigrams * 2)
  }
  return score
}

function evidenceScore(candidate: HistoricalSessionCandidate, evidence: SessionRecoveryEvidence): number {
  const firstSeenAt = typeof evidence.firstSeenAt === 'string' ? Date.parse(evidence.firstSeenAt) : Number.NaN
  if (!Number.isFinite(firstSeenAt)) return 0
  let score = 0
  if (candidate.createdAt > 0) {
    if (candidate.createdAt <= firstSeenAt + 5 * 60_000) score += 6
    else if (candidate.createdAt > firstSeenAt + 24 * 60 * 60_000) score -= 12
  }
  if (candidate.modifiedAt >= firstSeenAt - 24 * 60 * 60_000) score += 14
  else if (candidate.modifiedAt >= firstSeenAt - 7 * 24 * 60 * 60_000) score += 4
  else score -= 8
  return score
}

function matchScore(
  agent: Pick<AgentConfig, 'name' | 'cwd'>,
  candidate: HistoricalSessionCandidate,
  evidence: SessionRecoveryEvidence,
): number {
  const name = comparableText(agent.name)
  const prompt = comparableText(candidate.searchText)
  // Short or provider-generated names (for example "Codex · codex11") are
  // not enough evidence to choose a historical conversation automatically.
  if (name.length < 6 || prompt.length < 6) return 0
  let score = 0
  if (prompt === name) score = 100
  else if (name.length >= 8 && prompt.startsWith(name)) score = 90
  else if (prompt.length >= 8 && name.startsWith(prompt)) score = 85
  else if (name.length >= 12 && prompt.includes(name)) score = 80
  else score = semanticNameScore(name, comparableText(`${candidate.searchText} ${candidate.cwd}`))
  if (score === 0) return 0
  if (agent.cwd && candidate.cwd && path.resolve(agent.cwd) === candidate.cwd) score += 8
  return score + evidenceScore(candidate, evidence)
}

export class SessionRecoveryResolver {
  private readonly codexSessionRoots: string[]
  private readonly codexStateDatabasePath: string
  private readonly claudeProjectsRoot: string
  private readonly antigravityBrainRoot: string
  private readonly cacheMilliseconds: number
  private readonly cache = new Map<RecoveryProvider, { expiresAt: number; candidates: HistoricalSessionCandidate[] }>()

  constructor(options: SessionRecoveryResolverOptions = {}) {
    const codexHome = process.env.CODEX_HOME && path.isAbsolute(process.env.CODEX_HOME)
      ? path.resolve(process.env.CODEX_HOME)
      : path.join(os.homedir(), '.codex')
    this.codexSessionRoots = (options.codexSessionRoots ?? [
      path.join(codexHome, 'sessions'),
      path.join(codexHome, 'archived_sessions'),
    ]).map((root) => path.resolve(root))
    this.codexStateDatabasePath = path.resolve(
      options.codexStateDatabasePath ?? path.join(codexHome, 'state_5.sqlite'),
    )
    this.claudeProjectsRoot = path.resolve(options.claudeProjectsRoot ?? path.join(os.homedir(), '.claude', 'projects'))
    this.antigravityBrainRoot = path.resolve(
      options.antigravityBrainRoot ?? path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain'),
    )
    this.cacheMilliseconds = Math.max(0, options.cacheMilliseconds ?? 30_000)
  }

  async resolve(
    agent: Pick<AgentConfig, 'kind' | 'name' | 'cwd'>,
    evidence: SessionRecoveryEvidence = {},
  ): Promise<HistoricalSessionRecovery | null> {
    if (agent.kind !== 'codex' && agent.kind !== 'claude' && agent.kind !== 'antigravity') return null
    const candidates = await this.candidates(agent.kind)
    const bySession = new Map<string, { candidate: HistoricalSessionCandidate; score: number }>()
    for (const candidate of candidates) {
      if (evidence.excludedSessionIds?.has(candidate.sessionId)) continue
      const score = matchScore(agent, candidate, evidence)
      if (score === 0) continue
      const current = bySession.get(candidate.sessionId)
      if (!current || score > current.score || (score === current.score && candidate.modifiedAt > current.candidate.modifiedAt)) {
        bySession.set(candidate.sessionId, { candidate, score })
      }
    }
    const matches = [...bySession.values()].sort((left, right) => (
      right.score - left.score || right.candidate.modifiedAt - left.candidate.modifiedAt
    ))
    if (!matches[0] || matches[0].score < 24 || (matches[1] && matches[0].score - matches[1].score < 8)) return null
    return {
      provider: matches[0].candidate.provider,
      sessionId: matches[0].candidate.sessionId,
      matchedBy: 'local-history',
    }
  }

  /**
   * Verifies an explicitly supplied provider identifier against provider-owned
   * local artifacts. This is deliberately separate from fuzzy name matching:
   * an exact mobile restore must either prove the requested conversation or do
   * nothing.
   */
  async resolveExact(
    provider: RecoveryProvider,
    sessionIdValue: string,
  ): Promise<HistoricalSessionRecovery | null> {
    const sessionId = validSessionId(sessionIdValue)
    if (!sessionId || !['codex', 'claude', 'antigravity'].includes(provider)) return null
    let exists = false
    if (provider === 'codex') {
      exists = await this.exactCodexSessionExists(sessionId)
    } else if (provider === 'claude') {
      const files = await historyFiles(
        [this.claudeProjectsRoot],
        (filePath) => path.basename(filePath) === `${sessionId}.jsonl`,
      )
      exists = files.length > 0
    } else {
      const appDataRoot = path.dirname(this.antigravityBrainRoot)
      const candidates = [
        path.join(this.antigravityBrainRoot, sessionId, '.system_generated', 'logs', 'transcript.jsonl'),
        path.join(this.antigravityBrainRoot, sessionId, '.system_generated', 'logs', 'transcript_full.jsonl'),
        path.join(appDataRoot, 'conversations', `${sessionId}.db`),
        path.join(appDataRoot, 'conversations', `${sessionId}.pb`),
      ]
      for (const candidate of candidates) {
        try {
          if ((await fs.stat(candidate)).isFile()) {
            exists = true
            break
          }
        } catch {
          // Keep checking other provider-owned artifacts.
        }
      }
    }
    return exists ? { provider, sessionId, matchedBy: 'local-history' } : null
  }

  private async exactCodexSessionExists(sessionId: string): Promise<boolean> {
    let database: DatabaseSync | null = null
    try {
      database = new DatabaseSync(this.codexStateDatabasePath, { readOnly: true })
      const row = database.prepare(
        'SELECT rollout_path AS rolloutPath FROM threads WHERE id = ? LIMIT 1',
      ).get(sessionId) as { rolloutPath?: unknown } | undefined
      if (typeof row?.rolloutPath === 'string') {
        const candidate = path.resolve(row.rolloutPath)
        if (path.extname(candidate) === '.jsonl'
          && this.codexSessionRoots.some((root) => isInside(candidate, root))) {
          try {
            if ((await fs.stat(candidate)).isFile()) return true
          } catch {
            // Fall through to the bounded provider-root scan.
          }
        }
      }
    } catch {
      // Older Codex versions may not have a usable thread index.
    } finally {
      try {
        database?.close()
      } catch {
        // Codex may replace its state database during an upgrade.
      }
    }
    const files = await historyFiles(
      this.codexSessionRoots,
      (filePath) => path.extname(filePath) === '.jsonl'
        && (path.basename(filePath) === `${sessionId}.jsonl`
          || path.basename(filePath).endsWith(`-${sessionId}.jsonl`)),
    )
    return files.length > 0
  }

  private async candidates(provider: RecoveryProvider): Promise<HistoricalSessionCandidate[]> {
    const cached = this.cache.get(provider)
    if (cached && cached.expiresAt >= Date.now()) return cached.candidates
    let files: string[]
    if (provider === 'codex') {
      const databaseCandidates = this.codexDatabaseCandidates()
      if (databaseCandidates.length > 0) {
        this.cache.set(provider, { expiresAt: Date.now() + this.cacheMilliseconds, candidates: databaseCandidates })
        return databaseCandidates
      }
      files = await historyFiles(this.codexSessionRoots, (filePath) => path.extname(filePath) === '.jsonl')
    } else if (provider === 'claude') {
      files = await historyFiles([this.claudeProjectsRoot], (filePath) => path.extname(filePath) === '.jsonl')
    } else {
      files = await historyFiles(
        [this.antigravityBrainRoot],
        (filePath) => path.basename(filePath) === 'transcript.jsonl',
      )
    }

    const candidates: HistoricalSessionCandidate[] = []
    for (let index = 0; index < files.length; index += 8) {
      const batch = files.slice(index, index + 8)
      const parsed = await Promise.all(batch.map(async (filePath) => {
        const snapshot = await readHead(filePath)
        if (!snapshot) return null
        if (provider === 'codex') return codexCandidate(snapshot.text, snapshot.modifiedAt)
        if (provider === 'claude') return claudeCandidate(filePath, snapshot.text, snapshot.modifiedAt)
        return antigravityCandidate(filePath, this.antigravityBrainRoot, snapshot.text, snapshot.modifiedAt)
      }))
      candidates.push(...parsed.filter((candidate): candidate is HistoricalSessionCandidate => Boolean(candidate)))
    }
    this.cache.set(provider, { expiresAt: Date.now() + this.cacheMilliseconds, candidates })
    return candidates
  }

  private codexDatabaseCandidates(): HistoricalSessionCandidate[] {
    let database: DatabaseSync | null = null
    try {
      database = new DatabaseSync(this.codexStateDatabasePath, { readOnly: true })
      const rows = database.prepare(`
        SELECT id, cwd, title, name, first_user_message, preview,
               created_at, updated_at, created_at_ms, updated_at_ms
        FROM threads
      `).all() as Array<Record<string, unknown>>
      return rows.flatMap((row): HistoricalSessionCandidate[] => {
        const sessionId = validSessionId(row.id)
        if (!sessionId) return []
        const text = [row.title, row.name, row.first_user_message, row.preview]
          .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
          .join(' ')
          .slice(0, 32_768)
        if (!text) return []
        const cwd = typeof row.cwd === 'string' && row.cwd ? path.resolve(row.cwd) : ''
        const createdSeconds = typeof row.created_at === 'number' ? row.created_at * 1_000 : 0
        const updatedSeconds = typeof row.updated_at === 'number' ? row.updated_at * 1_000 : 0
        const createdAt = typeof row.created_at_ms === 'number' ? row.created_at_ms : createdSeconds
        const modifiedAt = typeof row.updated_at_ms === 'number' ? row.updated_at_ms : updatedSeconds
        return [{ provider: 'codex', sessionId, searchText: text, cwd, createdAt, modifiedAt }]
      })
    } catch {
      return []
    } finally {
      try {
        database?.close()
      } catch {
        // Codex may replace its local state database during an upgrade.
      }
    }
  }
}
