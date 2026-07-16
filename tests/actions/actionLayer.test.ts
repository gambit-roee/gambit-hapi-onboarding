// Phase A basic tests (plan/TESTS.md): a read action executes and returns data; a write
// action produces a pending-confirmation card instead of executing immediately.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { http } from 'msw'
import {
  confirmPendingSign,
  loadInitialData,
  requestSignPlayer,
  startTrade,
  tradeDraftToRequest,
  validateTradeDraft,
} from '../../src/actions/actionLayer'
import { API_BASE } from '../../src/services/bballGmClient'
import type { ContractTier, TradeDraft } from '../../src/types/domain'
import type { AppEvent } from '../../src/state/types'
import { server } from '../mocks/server'
import { allPlayers, allTeams, players, salaryCapFixture, teams, validationResultFixture } from '../fixtures'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const minTier: ContractTier = {
  id: 'minimum',
  label: 'Veteran Minimum',
  firstYearSalary: 3_300_000,
  maxYears: 2,
  eligible: true,
}

function capture() {
  const events: AppEvent[] = []
  const dispatch = vi.fn((e: AppEvent) => events.push(e))
  return { events, dispatch }
}

describe('loadInitialData (read)', () => {
  it('fetches everything and dispatches INIT_DATA_LOADED', async () => {
    const { events, dispatch } = capture()
    await loadInitialData(dispatch)
    expect(events).toEqual([
      {
        type: 'INIT_DATA_LOADED',
        teams: allTeams,
        players: allPlayers,
        salaryCap: salaryCapFixture,
        draftPicks: [],
      },
    ])
  })
})

describe('requestSignPlayer (write — guardrail)', () => {
  it('creates a pending card and does NOT call the sign endpoint', () => {
    let signCalled = false
    server.use(
      http.post(`${API_BASE}/players/:id/sign`, () => {
        signCalled = true
        return new Response(null, { status: 500 })
      }),
    )
    const { events, dispatch } = capture()
    requestSignPlayer(dispatch, players.freeAgent, minTier, 'chat')
    expect(signCalled).toBe(false)
    expect(events).toEqual([
      {
        type: 'PENDING_SIGN_CREATED',
        source: 'chat',
        pending: {
          kind: 'sign_player',
          playerId: players.freeAgent.id,
          playerName: 'Malik Beasley',
          teamName: 'Pistons',
          tierLabel: 'Veteran Minimum',
          years: 2,
          firstYearSalary: 3_300_000,
          snapshot: { signingStatus: 'free-agent', teamId: 5 },
        },
      },
    ])
  })
})

describe('confirmPendingSign', () => {
  it('re-checks state and executes when it still matches the snapshot', async () => {
    let signedBody: unknown = null
    server.use(
      http.post(`${API_BASE}/players/:id/sign`, async ({ request }) => {
        signedBody = await request.json()
        return Response.json(players.freeAgent)
      }),
    )
    const { events, dispatch } = capture()
    requestSignPlayer(dispatch, players.freeAgent, minTier, 'chat')
    const pending = events[0].type === 'PENDING_SIGN_CREATED' ? events[0].pending : null
    await confirmPendingSign(dispatch, pending!, 'chat')
    expect(signedBody).toEqual({ years: 2, firstYearSalary: 3_300_000 })
    expect(events.at(-1)).toMatchObject({ type: 'PLAYER_SIGNED' })
  })
})

describe('trade actions', () => {
  it('startTrade dispatches TRADE_STARTED with labels', () => {
    const { events, dispatch } = capture()
    startTrade(dispatch, teams.celtics, teams.lakers, 'ui')
    expect(events).toEqual([
      {
        type: 'TRADE_STARTED',
        teamA: { id: 2, label: 'Boston Celtics' },
        teamB: { id: 14, label: 'Los Angeles Lakers' },
        source: 'ui',
      },
    ])
  })

  it('maps a draft to the /trades/validate request shape', () => {
    const draft: TradeDraft = {
      sides: [
        { teamId: 2, playersOut: [16991], picksOut: [] },
        { teamId: 14, playersOut: [17329], picksOut: [301] },
      ],
      lastValidation: null,
    }
    expect(tradeDraftToRequest(draft)).toEqual({
      teams: [
        {
          teamId: 2,
          sendingPlayerIds: [16991],
          receivingPlayerIds: [17329],
          sendingPickIds: [],
          receivingPickIds: [301],
        },
        {
          teamId: 14,
          sendingPlayerIds: [17329],
          receivingPlayerIds: [16991],
          sendingPickIds: [301],
          receivingPickIds: [],
        },
      ],
    })
  })

  it('validateTradeDraft dispatches the parsed result', async () => {
    const { events, dispatch } = capture()
    await validateTradeDraft(
      dispatch,
      { sides: [{ teamId: 2, playersOut: [], picksOut: [] }, { teamId: 14, playersOut: [17329], picksOut: [] }], lastValidation: null },
      'chat',
    )
    expect(events).toEqual([
      { type: 'TRADE_VALIDATED', result: validationResultFixture, source: 'chat' },
    ])
  })
})
