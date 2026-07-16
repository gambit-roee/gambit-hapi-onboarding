// Phase A basic tests for the chat controller: a message flows NLU → action layer /
// clarification, and write intents produce a pending card rather than executing.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { http } from 'msw'
import { handleUserMessage } from '../../src/chat/controller'
import { API_BASE } from '../../src/services/bballGmClient'
import { initialState, type AppEvent, type AppState } from '../../src/state/types'
import { server } from '../mocks/server'
import { allPlayers, allTeams, players, salaryCapFixture } from '../fixtures'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const loaded: AppState = {
  ...initialState,
  loading: false,
  teams: allTeams,
  players: allPlayers,
  salaryCap: salaryCapFixture,
}

const withTrade: AppState = {
  ...loaded,
  tradeDraft: {
    sides: [
      { teamId: 2, playersOut: [], picksOut: [] },
      { teamId: 14, playersOut: [], picksOut: [] },
    ],
    lastValidation: null,
  },
}

function capture() {
  const events: AppEvent[] = []
  const dispatch = vi.fn((e: AppEvent) => events.push(e))
  return { events, dispatch }
}

describe('handleUserMessage', () => {
  it('always echoes the user message first', async () => {
    const { events, dispatch } = capture()
    await handleUserMessage('help', loaded, dispatch)
    expect(events[0]).toEqual({ type: 'USER_MESSAGE', text: 'help' })
  })

  it('answers a read query with templated text (no raw JSON)', async () => {
    const { events, dispatch } = capture()
    await handleUserMessage('salary cap', loaded, dispatch)
    const reply = events[1]
    expect(reply).toMatchObject({ type: 'BOT_MESSAGE' })
    if (reply.type === 'BOT_MESSAGE') {
      expect(reply.text).toContain('$165.0M')
      expect(reply.text).not.toContain('{')
    }
  })

  it('selects the team in the UI when a roster is asked for in chat (two-way sync)', async () => {
    const { events, dispatch } = capture()
    await handleUserMessage('Boston roster', loaded, dispatch)
    expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TEAM_SELECTED', 'BOT_MESSAGE'])
  })

  it('creates a pending card for a sign request — never executes directly', async () => {
    server.use(
      http.get(`${API_BASE}/players/:id/contract-options`, () =>
        Response.json({
          playerId: players.freeAgent.id,
          playerName: players.freeAgent.name,
          yearsExperience: 9,
          birdRightsType: null,
          maxYears: 4,
          maxSalary: 50_000_000,
          maxOfferable: 14_000_000,
          capRoom: 0,
          raisePct: 5,
          tiers: [
            { id: 'minimum', label: 'Veteran Minimum', firstYearSalary: 3_300_000, maxYears: 2, eligible: true },
          ],
        }),
      ),
    )
    const { events, dispatch } = capture()
    await handleUserMessage('sign Malik Beasley to the minimum', loaded, dispatch)
    expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'PENDING_SIGN_CREATED'])
  })

  it('asks which tier when the sign request has no tier (missing slot → clarification)', async () => {
    server.use(
      http.get(`${API_BASE}/players/:id/contract-options`, () =>
        Response.json({
          playerId: players.freeAgent.id,
          playerName: players.freeAgent.name,
          yearsExperience: 9,
          birdRightsType: null,
          maxYears: 4,
          maxSalary: 50_000_000,
          maxOfferable: 14_000_000,
          capRoom: 0,
          raisePct: 5,
          tiers: [
            { id: 'minimum', label: 'Veteran Minimum', firstYearSalary: 3_300_000, maxYears: 2, eligible: true },
            { id: 'mle', label: 'Mid-Level Exception', firstYearSalary: 14_000_000, maxYears: 4, eligible: true },
          ],
        }),
      ),
    )
    const { events, dispatch } = capture()
    await handleUserMessage('sign Malik Beasley', loaded, dispatch)
    const reply = events[1]
    expect(reply.type).toBe('BOT_MESSAGE')
    if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('Which contract')
    expect(events.some((e) => e.type === 'PENDING_SIGN_CREATED')).toBe(false)
  })

  it('refuses to add a player from a team outside the trade', async () => {
    const stateWithOutsider: AppState = {
      ...withTrade,
      players: [...allPlayers, { ...players.jaylenBrown, id: 999, name: 'Kevin Durant', teamId: 55, teamName: 'Suns' }],
      tradeDraft: withTrade.tradeDraft,
    }
    const { events, dispatch } = capture()
    await handleUserMessage('add Kevin Durant to the trade', stateWithOutsider, dispatch)
    const reply = events[1]
    expect(reply.type).toBe('BOT_MESSAGE')
    if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain("isn't part of this trade")
  })

  it('adds a side player to the trade', async () => {
    const { events, dispatch } = capture()
    await handleUserMessage('add Jordan Poole to the trade', withTrade, dispatch)
    expect(events[1]).toMatchObject({
      type: 'TRADE_ASSET_ADDED',
      fromTeamId: 14,
      asset: { type: 'player', id: players.jordanPoole.id },
    })
  })

  it('asks for a trade to be started before adding assets', async () => {
    const { events, dispatch } = capture()
    await handleUserMessage('add Jordan Poole to the trade', loaded, dispatch)
    const reply = events[1]
    expect(reply.type).toBe('BOT_MESSAGE')
    if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('no active trade')
  })

  it('answers an ambiguous player with a clarification, never a guess', async () => {
    const twin = { ...players.jordanPoole, id: 888, name: 'Jordan Walsh' }
    const stateWithTwin: AppState = { ...loaded, players: [...allPlayers, twin] }
    const { events, dispatch } = capture()
    await handleUserMessage('who is Jordan', stateWithTwin, dispatch)
    const reply = events[1]
    expect(reply.type).toBe('BOT_MESSAGE')
    if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('did you mean')
  })

  it('refuses to commit an unvalidated trade', async () => {
    const state: AppState = {
      ...withTrade,
      tradeDraft: {
        sides: [
          { teamId: 2, playersOut: [players.jaylenBrown.id], picksOut: [] },
          { teamId: 14, playersOut: [], picksOut: [] },
        ],
        lastValidation: null,
      },
    }
    const { events, dispatch } = capture()
    await handleUserMessage('commit the trade', state, dispatch)
    const reply = events[1]
    expect(reply.type).toBe('BOT_MESSAGE')
    if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('Validate the trade first')
    expect(events.some((e) => e.type === 'PENDING_COMMIT_CREATED')).toBe(false)
  })

  it('creates a confirmation card for a validated legal trade — never commits directly', async () => {
    const state: AppState = {
      ...withTrade,
      tradeDraft: {
        sides: [
          { teamId: 2, playersOut: [players.jaylenBrown.id], picksOut: [] },
          { teamId: 14, playersOut: [players.jordanPoole.id], picksOut: [] },
        ],
        lastValidation: { isValid: true, teams: [], summary: 'ok', appliedRules: [] },
      },
    }
    const { events, dispatch } = capture()
    await handleUserMessage('commit the trade', state, dispatch)
    expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'PENDING_COMMIT_CREATED'])
    const pendingEvent = events[1]
    if (pendingEvent.type === 'PENDING_COMMIT_CREATED') {
      expect(pendingEvent.pending.summary).toContain('Jaylen Brown')
      expect(pendingEvent.pending.summary).toContain('Jordan Poole')
    }
  })

  it('falls back to a help hint on unrecognized input', async () => {
    const { events, dispatch } = capture()
    await handleUserMessage('bake me a cake', loaded, dispatch)
    const reply = events[1]
    expect(reply.type).toBe('BOT_MESSAGE')
    if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('help')
  })
})
