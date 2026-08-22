import { describe, expect, it } from 'vitest'
import type { AccessTokenVerifier, VerifiedSupabaseClaims } from '../core/auth/supabase-auth-service'
import { RemoteAuthorizationService } from '../core/remote/authorization-service'
import { canonicalRemoteRequest, p256PublicKeyFingerprint } from '../core/remote/device-signature'
import { PairingService } from '../core/remote/pairing-service'
import { RemoteIdempotencyService } from '../core/remote/idempotency-service'
import { CoreRemoteRequestRouter, type RemoteCoreActions } from '../core/remote/request-router'
import { RemoteStore } from '../core/remote/remote-store'
import type {
  RemoteAgentDetail,
  RemoteDashboard,
  RemoteEventsResult,
  RemoteTaskMessageParams,
  RemoteTaskView,
} from '../shared/remote-protocol'
import type { RemotePublicAuthState } from '../shared/remote-validation'
import { p256Fixture, signedEnvelope } from './remote-test-helpers'

const workstationId = '11111111-1111-4111-8111-111111111111'
const deviceId = '22222222-2222-4222-8222-222222222222'
const ownerId = '33333333-3333-4333-8333-333333333333'

class Verifier implements AccessTokenVerifier {
  getPublicState(): RemotePublicAuthState {
    return {
      phase: 'signed_in',
      userId: ownerId,
      email: 'owner@example.com',
      emailConfirmed: true,
      sessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      remoteAllowed: true,
      message: 'signed in',
    }
  }

  async verifyAccessToken(): Promise<VerifiedSupabaseClaims> {
    return {
      userId: ownerId,
      email: 'owner@example.com',
      expiresAt: Math.floor(Date.now() / 1_000) + 3_600,
      issuedAt: Math.floor(Date.now() / 1_000),
      sessionId: '66666666-6666-4666-8666-666666666666',
    }
  }
}

function task(id = 'task-current', active = true, agentId = 'agent-1'): RemoteTaskView {
  return {
    id,
    agentId,
    adapter: 'codex-structured',
    status: active ? 'running' : 'completed',
    summary: active ? 'Agent is running.' : 'Agent completed.',
    createdAt: '2026-08-07T10:00:00.000Z',
    updatedAt: '2026-08-07T10:01:00.000Z',
    version: active ? 1 : 2,
    active,
  }
}

function dashboard(): RemoteDashboard {
  return {
    capturedAt: '2026-08-07T10:01:00.000Z',
    groups: [{ id: 'group-1', name: 'Group', order: 0 }],
    projects: [{ id: 'project-1', groupId: 'group-1', name: 'Project', emoji: 'P', color: '#123456', order: 0 }],
    agents: [{
      id: 'agent-1',
      projectId: 'project-1',
      order: 0,
      name: 'Agent One',
      kind: 'codex',
      emoji: 'A',
      color: '#123456',
      status: 'working',
      pid: 4321,
      sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      updatedAt: '2026-08-07T10:01:00.000Z',
      createdAt: null, workingDirectory: '/workspace/one', goal: '', note: '', firstPrompt: '', latestPrompt: '', lastCompletedResponse: '',
      task: task(),
      capabilities: { view: true, viewEvents: true, terminal: true, recover: false, message: true, approve: true, interrupt: true },
    }, {
      id: 'agent-hidden',
      projectId: 'project-1',
      order: 1,
      name: 'Hidden Agent',
      kind: 'claude',
      emoji: 'H',
      color: '#654321',
      status: 'working',
      pid: null,
      sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      updatedAt: '2026-08-07T10:01:00.000Z',
      createdAt: null, workingDirectory: '/workspace/hidden', goal: '', note: '', firstPrompt: '', latestPrompt: '', lastCompletedResponse: '',
      task: null,
      capabilities: { view: true, viewEvents: true, terminal: false, recover: true, message: false, approve: false, interrupt: false },
    }],
    cursor: { streamId: 'source-stream', oldestAvailableSeq: 1, latestSeq: 10 },
  }
}

describe('CoreRemoteRequestRouter', () => {
  it('authenticates in Core, intersects grants, preserves completed-task events and binds streams to one connection', async () => {
    const key = p256Fixture()
    const store = new RemoteStore(':memory:')
    const verifier = new Verifier()
    store.bindWorkstation({ id: workstationId, ownerUserId: ownerId, name: 'Office PC' })
    store.setRemoteEnabled(true)
    store.activateDevice({
      id: deviceId,
      ownerUserId: ownerId,
      publicJwk: key.publicJwk,
      fingerprint: p256PublicKeyFingerprint(key.publicJwk),
      name: 'Phone',
    })
    store.setGrant({
      deviceId,
      agentId: 'agent-1',
      canView: true,
      canMessage: true,
      canInterrupt: false,
      canApprove: false,
    })
    let resetEvents = false
    let cursorBatches = false
    let messageCalls = 0
    let historyCalls = 0
    let recoveryCalls = 0
    let firstMessageParams: RemoteTaskMessageParams | null = null
    const actions: RemoteCoreActions = {
      dashboard,
      agent: (agentId): RemoteAgentDetail => ({
        agent: dashboard().agents.find((agent) => agent.id === agentId)!,
        approvals: [],
        cursor: dashboard().cursor,
      }),
      history: (agentId, before, limit) => ({
        agentId,
        provider: 'codex',
        sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        capturedAt: '2026-08-07T10:05:00.000Z',
        sourceBytes: 4096,
        scannedBytes: before == null ? 1024 : 512,
        entries: [{
          id: 'history-12', role: 'user', text: `page size ${limit}`,
          timestamp: '2026-08-07T10:00:00.000Z', truncated: false,
        }],
        nextBefore: before == null ? 3072 : null,
        hasMore: before == null,
      }),
      task: (taskId) => task(taskId, taskId !== 'task-completed', taskId === 'task-hidden' ? 'agent-hidden' : 'agent-1'),
      events: (params): RemoteEventsResult => cursorBatches
        ? params.afterSeq < 12
          ? {
              streamId: 'source-stream', oldestAvailableSeq: 1, latestSeq: 13, resetRequired: false,
              events: [{
                seq: 12, taskId: 'task-hidden', taskVersion: 1, type: 'task.updated', status: 'running',
                summary: 'Hidden task changed.', createdAt: '2026-08-07T10:03:00.000Z',
              }],
            }
          : {
              streamId: 'source-stream', oldestAvailableSeq: 1, latestSeq: 13, resetRequired: false,
              events: [{
                seq: 13, taskId: 'task-current', taskVersion: 1, type: 'task.updated', status: 'running',
                summary: 'Visible task changed.', createdAt: '2026-08-07T10:04:00.000Z',
              }],
            }
        : resetEvents
        ? { streamId: 'source-new', oldestAvailableSeq: 4, latestSeq: 9, events: [], resetRequired: true }
        : {
            streamId: 'source-stream',
            oldestAvailableSeq: 1,
            latestSeq: 11,
            resetRequired: false,
            events: [{
              seq: 11,
              taskId: 'task-completed',
              taskVersion: 2,
              type: 'task.completed',
              status: 'completed',
              summary: 'Agent completed.',
              createdAt: '2026-08-07T10:02:00.000Z',
            }],
          },
      recoverAgent: (_agentId, effectGuard) => {
        effectGuard()
        recoveryCalls += 1
        return { ok: true, action: 'recovery-started', message: 'Recovery started.' }
      },
      message: (params, effectGuard) => {
        effectGuard()
        firstMessageParams ??= params
        messageCalls += 1
        return { ok: true, requestId: params.requestId }
      },
      toggleHistory: (_params, effectGuard) => {
        effectGuard()
        historyCalls += 1
        return { ok: true }
      },
      interrupt: () => ({ ok: true }),
      decideApproval: () => ({ ok: true }),
      terminalFrame: (taskId) => ({
        agentId: 'agent-1', taskId, capturedAt: '2026-08-07T10:05:00.000Z',
        sequence: 1, columns: 80, rows: 24, content: 'live terminal',
      }),
    }
    const authorization = new RemoteAuthorizationService(store, verifier)
    const pairing = new PairingService(store, verifier)
    const admittedAt = Date.now()
    const router = new CoreRemoteRequestRouter(
      actions,
      authorization,
      pairing,
      new RemoteIdempotencyService(store),
      () => admittedAt,
    )

    const dashboardResponse = await router.handle(signedEnvelope({ privateKey: key.privateKey, workstationId, deviceId }))
    expect(dashboardResponse.status).toBe(200)
    expect((dashboardResponse.body as RemoteDashboard).agents).toHaveLength(1)
    expect((dashboardResponse.body as RemoteDashboard).groups).toHaveLength(1)
    expect((dashboardResponse.body as RemoteDashboard).projects).toHaveLength(1)
    expect((dashboardResponse.body as RemoteDashboard).agents[0]).toMatchObject({
      pid: 4321,
      sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    })
    expect(JSON.stringify(dashboardResponse.body)).not.toContain('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    expect((dashboardResponse.body as RemoteDashboard).agents[0].capabilities).toEqual({
      view: true,
      viewEvents: true,
      terminal: true,
      recover: false,
      message: true,
      approve: false,
      interrupt: false,
    })

    const terminalFrame = await router.handle(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      target: '/v1/tasks/task-current/terminal-frame',
    }))
    expect(terminalFrame).toMatchObject({ status: 200, body: { content: 'live terminal', agentId: 'agent-1' } })

    const historyPage = await router.handle(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      target: '/v1/agents/agent-1/history?before=3072&limit=7',
    }))
    expect(historyPage).toMatchObject({
      status: 200,
      body: { agentId: 'agent-1', scannedBytes: 512, entries: [{ text: 'page size 7' }] },
    })

    const hiddenHistory = await router.handle(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      target: '/v1/agents/agent-hidden/history?limit=12',
    }))
    expect(hiddenHistory).toMatchObject({ status: 403, body: { error: { code: 'AGENT_PERMISSION_DENIED' } } })

    const recovery = await router.handle(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      method: 'POST',
      target: '/v1/agents/agent-1/recover',
      body: Buffer.from('{}'),
    }))
    expect(recovery).toMatchObject({ status: 200, body: { action: 'recovery-started' } })
    expect(recoveryCalls).toBe(1)

    const eventsResponse = await router.handle(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      target: '/v1/events?afterSeq=10',
    }))
    expect((eventsResponse.body as RemoteEventsResult).events).toHaveLength(1)
    expect((eventsResponse.body as RemoteEventsResult).events[0].taskId).toBe('task-completed')

    const messageBody = Buffer.from(JSON.stringify({ expectedTaskVersion: 1, message: 'Continue.' }))
    const messageRequestId = '77777777-7777-4777-8777-777777777777'
    const messageEnvelope = signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      method: 'POST',
      target: '/v1/tasks/task-current/messages',
      requestId: messageRequestId,
      // A valid signed request may be behind Core by up to the outer five-minute
      // protocol tolerance. Its inner action lifetime must begin at admission.
      timestampSeconds: Math.floor(admittedAt / 1_000) - 4 * 60,
      body: messageBody,
    })
    expect((await router.handle(messageEnvelope)).status).toBe(200)
    expect(firstMessageParams).toMatchObject({
      issuedAt: new Date(admittedAt).toISOString(),
      expiresAt: new Date(admittedAt + 60_000).toISOString(),
    })
    // An exact transport retry has a repeated signature nonce, but it may only
    // read the already-completed durable receipt.
    expect((await router.handle(messageEnvelope)).status).toBe(200)
    // A newly signed retry has a new timestamp/nonce; the outer operation hash
    // intentionally ignores those transport fields and replays the response.
    expect((await router.handle(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      method: 'POST',
      target: '/v1/tasks/task-current/messages',
      requestId: messageRequestId,
      timestampSeconds: Number(messageEnvelope.headers.timestamp) + 1,
      body: messageBody,
    }))).status).toBe(200)
    expect(messageCalls).toBe(1)

    const conflicting = await router.handle(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      method: 'POST',
      target: '/v1/tasks/task-current/messages',
      requestId: messageRequestId,
      body: Buffer.from(JSON.stringify({ expectedTaskVersion: 1, message: 'Different.' })),
    }))
    expect(conflicting).toMatchObject({
      status: 409,
      body: { error: { code: 'IDEMPOTENCY_CONFLICT' } },
    })
    expect(messageCalls).toBe(1)

    const uncertainEnvelope = signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      method: 'POST',
      target: '/v1/tasks/task-current/messages',
      requestId: '88888888-8888-4888-8888-888888888888',
      body: messageBody,
    })
    store.claimRequest({
      deviceId,
      requestId: uncertainEnvelope.headers.requestId,
      operationHash: canonicalRemoteRequest(uncertainEnvelope).operationHash,
    })
    store.markRequestUncertain(deviceId, uncertainEnvelope.headers.requestId)
    expect(await router.handle(uncertainEnvelope)).toMatchObject({
      status: 409,
      body: { error: { code: 'ACTION_RESULT_UNCERTAIN' } },
    })
    expect(messageCalls).toBe(1)

    const authenticatedWriteStatuses: number[] = []
    let noncesBeforeLimitedRequest = -1
    for (let index = 1; index <= 6; index += 1) {
      if (index === 6) noncesBeforeLimitedRequest = store.countSeenNonces(deviceId)
      const historyToggle = index === 1
      const response = await router.handle(signedEnvelope({
        privateKey: key.privateKey,
        workstationId,
        deviceId,
        method: 'POST',
        target: historyToggle
          ? '/v1/tasks/task-current/history-toggle'
          : '/v1/tasks/task-current/messages',
        requestId: `90000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        body: historyToggle
          ? Buffer.from(JSON.stringify({ expectedTaskVersion: 1 }))
          : messageBody,
      }))
      authenticatedWriteStatuses.push(response.status)
    }
    // The recovery and five earlier write candidates plus these first four consume the
    // verified device's 10/minute Core budget. Header-only impostors at the
    // HTTP layer cannot reserve this bucket.
    expect(authenticatedWriteStatuses).toEqual([200, 200, 200, 200, 429, 429])
    expect(historyCalls).toBe(1)
    expect(messageCalls).toBe(4)
    expect(store.countSeenNonces(deviceId)).toBe(noncesBeforeLimitedRequest)

    cursorBatches = true
    const sparseStream = await router.openStream(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      target: '/v1/events/stream?afterSeq=11&streamId=source-stream',
    }), 'gateway-sparse-grants')
    const hidden = await router.pollStream(sparseStream.streamId, 'gateway-sparse-grants')
    expect(hidden.events).toEqual([])
    expect(hidden.currentSeq).toBe(12)
    const visible = await router.pollStream(sparseStream.streamId, 'gateway-sparse-grants')
    expect(visible.events).toMatchObject([{ seq: 13, type: 'task.updated' }])
    expect(visible.currentSeq).toBe(13)
    cursorBatches = false

    resetEvents = true
    const stream = await router.openStream(signedEnvelope({
      privateKey: key.privateKey,
      workstationId,
      deviceId,
      target: '/v1/events/stream?afterSeq=0&streamId=source-old',
    }), 'gateway-connection-1')
    await expect(router.pollStream(stream.streamId, 'gateway-connection-2')).rejects.toMatchObject({ code: 'STREAM_NOT_FOUND' })
    const polled = await router.pollStream(stream.streamId, 'gateway-connection-1')
    expect(polled.events).toMatchObject([{ seq: 0, type: 'stream.reset' }])
    expect(polled.currentSeq).toBe(9)
    router.close()
    pairing.close()
    store.close()
  })
})
