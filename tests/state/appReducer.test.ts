// Phase A basic tests (plan/TESTS.md): dispatching an action produces the expected
// state transition, and state-changing events append a narration line to the feed.

import { describe, expect, it } from 'vitest'
import { appReducer } from '../../src/state/appReducer'
import { initialState, type AppState } from '../../src/state/types'
import { allPlayers, allTeams, salaryCapFixture, validationResultFixture } from '../fixtures'

function loadedState(): AppState {
  return appReducer(initialState, {
    type: 'INIT_DATA_LOADED',
    teams: allTeams,
    players: allPlayers,
    effectivePlayers: allPlayers,
    salaryCap: salaryCapFixture,
    draftPicks: [],
  })
}

function withTrade(state: AppState): AppState {
  return appReducer(state, {
    type: 'TRADE_STARTED',
    teamA: { id: 2, label: 'Boston Celtics' },
    teamB: { id: 14, label: 'Los Angeles Lakers' },
    source: 'chat',
  })
}

describe('appReducer', () => {
  it('stores loaded data and selects a default team', () => {
    const state = loadedState()
    expect(state.loading).toBe(false)
    expect(state.teams).toEqual(allTeams)
    expect(state.selectedTeamId).toBe(allTeams[0].id)
  })

  it('appends user messages to the feed', () => {
    const state = appReducer(loadedState(), { type: 'USER_MESSAGE', text: 'show teams' })
    expect(state.messages.at(-1)).toMatchObject({ kind: 'user', text: 'show teams' })
  })

  it('enters trade context when the trade machine is opened, exits on clear/commit', () => {
    let state = appReducer(loadedState(), { type: 'TRADE_MACHINE_OPENED', source: 'chat' })
    expect(state.chatFocus).toBe('trade')
    expect(state.messages.at(-1)?.text).toBe('Opened the trade machine.')
    state = appReducer(state, { type: 'TRADE_CLEARED', source: 'chat' })
    expect(state.chatFocus).toBeNull()

    state = appReducer(loadedState(), { type: 'TRADE_MACHINE_OPENED', source: 'chat' })
    state = appReducer(state, {
      type: 'TRADE_COMMITTED',
      summary: 'x',
      effectivePlayers: [],
      source: 'ui',
    })
    expect(state.chatFocus).toBeNull()
  })

  it('builds a complete draft atomically from a one-message proposal and narrates it', () => {
    const state = appReducer(loadedState(), {
      type: 'TRADE_PROPOSED',
      teamA: { id: 2, label: 'Boston Celtics' },
      teamB: { id: 14, label: 'Los Angeles Lakers' },
      sides: [
        { teamId: 2, playersOut: [16991], picksOut: [301] },
        { teamId: 14, playersOut: [17329], picksOut: [] },
      ],
      summary: 'Boston Celtics send Jaylen Brown, Celtics 2027 R1; Los Angeles Lakers send Jordan Poole',
      source: 'chat',
    })
    expect(state.tradeDraft).toEqual({
      sides: [
        { teamId: 2, playersOut: [16991], picksOut: [301] },
        { teamId: 14, playersOut: [17329], picksOut: [] },
      ],
      lastValidation: null,
    })
    expect(state.messages.at(-1)).toMatchObject({ kind: 'event' })
    expect(state.messages.at(-1)?.text).toContain('Trade proposed')
    expect(state.messages.at(-1)?.text).not.toContain('{')
  })

  it('tracks the site-builder projection state and reports failures loudly', () => {
    let state = appReducer(loadedState(), { type: 'SITE_BUILDER_SYNC_STARTED' })
    expect(state.siteSync).toBe('syncing')
    state = appReducer(state, { type: 'SITE_BUILDER_SYNCED' })
    expect(state.siteSync).toBe('synced')
    state = appReducer(state, {
      type: 'SITE_BUILDER_SYNC_FAILED',
      reason: 'site builder automation failed at "rosters loaded"',
    })
    expect(state.siteSync).toBe('failed')
    const last = state.messages.at(-1)
    expect(last).toMatchObject({ kind: 'error' })
    expect(last?.text).toContain('out of sync')
    expect(last?.text).toContain('chat-side trade is intact')
    expect(last?.text).not.toContain('{')
  })

  it('starts a trade draft with two empty sides and narrates it', () => {
    const state = withTrade(loadedState())
    expect(state.tradeDraft).toEqual({
      sides: [
        { teamId: 2, playersOut: [], picksOut: [] },
        { teamId: 14, playersOut: [], picksOut: [] },
      ],
      lastValidation: null,
    })
    expect(state.messages.at(-1)).toMatchObject({
      kind: 'event',
      text: 'Trade started between the Boston Celtics and the Los Angeles Lakers.',
    })
  })

  it('adds an asset to the correct side without duplicates', () => {
    let state = withTrade(loadedState())
    const add = {
      type: 'TRADE_ASSET_ADDED',
      fromTeamId: 2,
      fromTeamLabel: 'Boston Celtics',
      toTeamLabel: 'Los Angeles Lakers',
      asset: { type: 'player', id: 16991, label: 'Jaylen Brown ($53.0M/yr)' },
      source: 'ui',
    } as const
    state = appReducer(state, add)
    state = appReducer(state, add)
    expect(state.tradeDraft?.sides[0].playersOut).toEqual([16991])
    expect(state.tradeDraft?.sides[1].playersOut).toEqual([])
  })

  it('invalidates the previous validation when the draft changes', () => {
    let state = withTrade(loadedState())
    state = appReducer(state, {
      type: 'TRADE_VALIDATED',
      result: validationResultFixture,
      source: 'chat',
    })
    expect(state.tradeDraft?.lastValidation).toEqual(validationResultFixture)
    state = appReducer(state, {
      type: 'TRADE_ASSET_ADDED',
      fromTeamId: 2,
      fromTeamLabel: 'Boston Celtics',
      toTeamLabel: 'Los Angeles Lakers',
      asset: { type: 'player', id: 16991, label: 'Jaylen Brown' },
      source: 'ui',
    })
    expect(state.tradeDraft?.lastValidation).toBeNull()
  })

  it('stores a pending sign action and clears it on cancel', () => {
    const pending = {
      kind: 'sign_player',
      playerId: 17500,
      playerName: 'Malik Beasley',
      teamName: 'Pistons',
      tierLabel: 'Veteran Minimum',
      years: 2,
      firstYearSalary: 3_300_000,
      snapshot: { signingStatus: 'free-agent', teamId: 5 },
    } as const
    let state = appReducer(loadedState(), { type: 'PENDING_SIGN_CREATED', pending, source: 'chat' })
    expect(state.pendingAction).toEqual(pending)
    state = appReducer(state, {
      type: 'PENDING_SIGN_CANCELLED',
      pending,
      reason: 'user',
      source: 'ui',
    })
    expect(state.pendingAction).toBeNull()
  })

  it('clears the trade draft', () => {
    const state = appReducer(withTrade(loadedState()), { type: 'TRADE_CLEARED', source: 'ui' })
    expect(state.tradeDraft).toBeNull()
  })
})
