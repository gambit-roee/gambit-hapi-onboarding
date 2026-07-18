// Phase A basic tests (plan/TESTS.md): a read action executes and returns data; a write
// action produces a pending-confirmation card instead of executing immediately.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { http } from 'msw'
import {
  confirmPendingCommit,
  confirmPendingSign,
  loadInitialData,
  requestCommitTrade,
  requestSignPlayer,
  startTrade,
  tradeDraftToRequest,
  validateTradeDraft,
} from '../../src/actions/actionLayer'
import { COMMITTED_TRADES_KEY, SIGNED_FAS_KEY, registerSiteReloader } from '../../src/services/siteBridge'
import { driverTiming, registerSiteWindow } from '../../src/services/siteDriver'
import { API_BASE } from '../../src/services/bballGmClient'
import type { ContractTier, TradeDraft } from '../../src/types/domain'
import type { AppEvent } from '../../src/state/types'
import { server } from '../mocks/server'
import { allPlayers, allTeams, players, salaryCapFixture, teams, validationResultFixture } from '../fixtures'
import { FakeSite } from '../helpers/fakeSite'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
beforeEach(() => localStorage.clear())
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
        effectivePlayers: allPlayers,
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
    // The signing is also recorded in the site's own localStorage so its UI shows it.
    expect(JSON.parse(localStorage.getItem(SIGNED_FAS_KEY)!)).toMatchObject([
      { playerId: players.freeAgent.id, contractYears: 2, salary: 3_300_000 },
    ])
  })
})

describe('commit trade (write — guardrail)', () => {
  const draft: TradeDraft = {
    sides: [
      { teamId: 2, playersOut: [16991], picksOut: [] },
      { teamId: 14, playersOut: [17329], picksOut: [] },
    ],
    lastValidation: { isValid: true, teams: [], summary: 'ok', appliedRules: [] },
  }

  it('requestCommitTrade creates a pending card without touching the site state', () => {
    const { events, dispatch } = capture()
    requestCommitTrade(dispatch, draft, 'Celtics send Jaylen Brown; Lakers send Jordan Poole', 'chat')
    expect(events).toEqual([
      {
        type: 'PENDING_COMMIT_CREATED',
        pending: { kind: 'commit_trade', draft, summary: 'Celtics send Jaylen Brown; Lakers send Jordan Poole' },
        source: 'chat',
      },
    ])
    expect(localStorage.getItem(COMMITTED_TRADES_KEY)).toBeNull()
  })

  it('commits natively through the site\'s own "Keep Trade" button — no localStorage write, no reload', async () => {
    const fake = new FakeSite({ BOS: ['Jaylen Brown'], LAL: ['Jordan Poole'] })
    registerSiteWindow(() => fake.window)
    const savedTiming = { ...driverTiming }
    driverTiming.intervalMs = 2
    driverTiming.timeoutMs = 250
    driverTiming.readyTimeoutMs = 250
    const reloader = vi.fn()
    registerSiteReloader(reloader)
    try {
      const { events, dispatch } = capture()
      requestCommitTrade(dispatch, draft, 'summary', 'chat')
      const pending = events[0].type === 'PENDING_COMMIT_CREATED' ? events[0].pending : null
      await confirmPendingCommit(dispatch, pending!, draft, allPlayers, [], allTeams, 'ui')
      expect(events.at(-1)).toMatchObject({ type: 'TRADE_COMMITTED', summary: 'summary' })
      expect(fake.committed).toBe(true) // the site's own button did the commit…
      expect(localStorage.getItem(COMMITTED_TRADES_KEY)).toBeNull() // …not our bridge write
      expect(reloader).not.toHaveBeenCalled() // and the site updated live, no reload
      expect(events.some((e) => e.type === 'BOT_MESSAGE')).toBe(false) // no fallback notice
    } finally {
      Object.assign(driverTiming, savedTiming)
      registerSiteWindow(null)
      registerSiteReloader(null)
      fake.destroy()
    }
  })

  it("falls back to the localStorage write + reload when the builder can't be driven, and says so", async () => {
    // No site window registered → DriverError('site-frame') → fallback path.
    const reloader = vi.fn()
    registerSiteReloader(reloader)
    try {
      const { events, dispatch } = capture()
      requestCommitTrade(dispatch, draft, 'summary', 'chat')
      const pending = events[0].type === 'PENDING_COMMIT_CREATED' ? events[0].pending : null
      await confirmPendingCommit(dispatch, pending!, draft, allPlayers, [], allTeams, 'ui')
      expect(events.at(-1)).toMatchObject({ type: 'TRADE_COMMITTED', summary: 'summary' })
      const notice = events.find((e) => e.type === 'BOT_MESSAGE')
      expect(notice).toBeDefined()
      if (notice?.type === 'BOT_MESSAGE') expect(notice.text).toContain("couldn't be driven")
      expect(JSON.parse(localStorage.getItem(COMMITTED_TRADES_KEY)!)).toEqual({
        playerTeam: { '16991': 14, '17329': 2 },
        pickTeam: {},
      })
      expect(reloader).toHaveBeenCalledTimes(1)
    } finally {
      registerSiteReloader(null)
    }
  })

  it('cancels the commit when the draft changed since the card was created', async () => {
    const { events, dispatch } = capture()
    requestCommitTrade(dispatch, draft, 'summary', 'chat')
    const pending = events[0].type === 'PENDING_COMMIT_CREATED' ? events[0].pending : null
    const changedDraft: TradeDraft = { ...draft, sides: [draft.sides[0], { ...draft.sides[1], playersOut: [] }] }
    await confirmPendingCommit(dispatch, pending!, changedDraft, allPlayers, [], allTeams, 'ui')
    expect(events.at(-1)).toMatchObject({ type: 'PENDING_COMMIT_CANCELLED', reason: 'state_changed' })
    expect(localStorage.getItem(COMMITTED_TRADES_KEY)).toBeNull()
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
