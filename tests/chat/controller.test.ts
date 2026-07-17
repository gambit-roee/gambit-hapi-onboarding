// Phase A basic tests for the chat controller: a message flows NLU → action layer /
// clarification, and write intents produce a pending card rather than executing.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { http } from 'msw'
import { handleUserMessage } from '../../src/chat/controller'
import { API_BASE } from '../../src/services/bballGmClient'
import { initialState, type AppEvent, type AppState } from '../../src/state/types'
import { registerSiteWindow } from '../../src/services/siteDriver'
import { server } from '../mocks/server'
import { FakeSite } from '../helpers/fakeSite'
import { allPlayers, allTeams, makePick, makePlayer, makeTeam, players, salaryCapFixture } from '../fixtures'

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

  describe('propose_trade (one-message full trade)', () => {
    it('builds the whole draft atomically and auto-validates', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage(
        'Lakers trade Jordan Poole to Boston for Jaylen Brown',
        loaded,
        dispatch,
      )
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'TRADE_PROPOSED',
        'TRADE_VALIDATED',
      ])
      const proposed = events[1]
      if (proposed.type === 'TRADE_PROPOSED') {
        expect(proposed.teamA.id).toBe(14) // Lakers named as sender → side A
        expect(proposed.teamB.id).toBe(2)
        expect(proposed.sides[0]).toEqual({
          teamId: 14,
          playersOut: [players.jordanPoole.id],
          picksOut: [],
        })
        expect(proposed.sides[1]).toEqual({
          teamId: 2,
          playersOut: [players.jaylenBrown.id],
          picksOut: [],
        })
        expect(proposed.summary).toContain('Jordan Poole')
        expect(proposed.summary).toContain('Jaylen Brown')
      }
    })

    it('infers both teams from the players when no team is named', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('trade Jaylen Brown for Jordan Poole', loaded, dispatch)
      const proposed = events[1]
      expect(proposed.type).toBe('TRADE_PROPOSED')
      if (proposed.type === 'TRADE_PROPOSED') {
        expect(proposed.teamA.id).toBe(2) // first out-asset's owner (Celtics) → side A
        expect(proposed.teamB.id).toBe(14)
      }
    })

    it('routes each asset by its actual owner, even against the sentence order', async () => {
      // Chris Paul is a Laker; the user puts him on the incoming side of a Lakers trade.
      const { events, dispatch } = capture()
      await handleUserMessage('trade Jordan Poole for Chris Paul', loaded, dispatch)
      const proposed = events[1]
      expect(proposed.type).toBe('BOT_MESSAGE') // both on the same team → not two teams
      if (proposed.type === 'BOT_MESSAGE') {
        expect(proposed.text).toContain("couldn't tell which two teams")
      }
    })

    it('resolves a pick phrase against the two teams and includes it', async () => {
      const state: AppState = { ...loaded, draftPicks: [makePick()] } // Celtics 2027 R1
      const { events, dispatch } = capture()
      await handleUserMessage(
        'trade Jaylen Brown and the 2027 first round pick for Jordan Poole',
        state,
        dispatch,
      )
      const proposed = events[1]
      expect(proposed.type).toBe('TRADE_PROPOSED')
      if (proposed.type === 'TRADE_PROPOSED') {
        expect(proposed.sides[0]).toEqual({
          teamId: 2,
          playersOut: [players.jaylenBrown.id],
          picksOut: [301],
        })
      }
    })

    it('is all-or-nothing: one bad name means no dispatch and one combined clarification', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage(
        'trade Jaylen Brown and Jordn Pool for Jordan Poole',
        loaded,
        dispatch,
      )
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'BOT_MESSAGE'])
      const reply = events[1]
      if (reply.type === 'BOT_MESSAGE') {
        expect(reply.text).toContain("couldn't build that trade")
        expect(reply.text).toContain('Nothing was applied')
        expect(reply.text).toContain('jordn pool')
      }
    })

    it('refuses free agents in a proposal', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('trade Malik Beasley for Jordan Poole', loaded, dispatch)
      const reply = events[1]
      expect(reply.type).toBe('BOT_MESSAGE')
      if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('free agent')
      expect(events.some((e) => e.type === 'TRADE_PROPOSED')).toBe(false)
    })

    it('refuses a proposal while a trade is already in progress', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('trade Jaylen Brown for Jordan Poole', withTrade, dispatch)
      const reply = events[1]
      expect(reply.type).toBe('BOT_MESSAGE')
      if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('already in progress')
    })
  })

  describe('intuitive names + "did you mean" accept flow', () => {
    it('resolves last-name-only trades when each name is unique', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('trade brown for paul', loaded, dispatch)
      const proposed = events[1]
      expect(proposed.type).toBe('TRADE_PROPOSED')
      if (proposed.type === 'TRADE_PROPOSED') {
        expect(proposed.summary).toContain('Jaylen Brown')
        expect(proposed.summary).toContain('Chris Paul')
      }
    })

    it('offers ONE combined corrected sentence when every failing name has a single candidate', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('trade brown for pual', loaded, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'BOT_MESSAGE', 'SUGGESTION_OFFERED'])
      const [, reply, offered] = events
      if (reply.type === 'BOT_MESSAGE') {
        expect(reply.text).toContain('Did you mean')
        expect(reply.text).toContain('Chris Paul')
      }
      if (offered.type === 'SUGGESTION_OFFERED') {
        expect(offered.corrected).toBe('trade brown for Chris Paul')
      }
      expect(events.some((e) => e.type === 'TRADE_PROPOSED')).toBe(false) // nothing applied
    })

    it('replying "yes" runs the corrected sentence (and only then proposes)', async () => {
      const state: AppState = { ...loaded, pendingSuggestion: 'trade brown for Chris Paul' }
      const { events, dispatch } = capture()
      await handleUserMessage('yes', state, dispatch)
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'SUGGESTION_CLEARED',
        'BOT_MESSAGE', // "Okay — using: …"
        'TRADE_PROPOSED',
        'TRADE_VALIDATED',
      ])
    })

    it('any other reply discards the offer and is processed normally', async () => {
      const state: AppState = { ...loaded, pendingSuggestion: 'trade brown for Chris Paul' }
      const { events, dispatch } = capture()
      await handleUserMessage('show teams', state, dispatch)
      expect(events[1]).toMatchObject({ type: 'SUGGESTION_CLEARED' })
      expect(events[2]).toMatchObject({ type: 'BOT_MESSAGE' }) // the standings, not a trade
      expect(events.some((e) => e.type === 'TRADE_PROPOSED')).toBe(false)
    })

    it('keeps the candidate list (no yes-flow) when a name is ambiguous', async () => {
      const george = makePlayer({ id: 99001, name: 'Paul George', teamId: 2, teamName: 'Celtics', teamAbbreviation: 'BOS' })
      const state: AppState = { ...loaded, players: [...allPlayers, george] }
      const { events, dispatch } = capture()
      await handleUserMessage('trade brown for paul', state, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'BOT_MESSAGE'])
      const reply = events[1]
      if (reply.type === 'BOT_MESSAGE') {
        expect(reply.text).toContain('matches several players')
        expect(reply.text).toContain('Chris Paul')
        expect(reply.text).toContain('Paul George')
      }
      expect(events.some((e) => e.type === 'SUGGESTION_OFFERED')).toBe(false)
    })
  })

  describe('view intents drive the real site', () => {
    let fake: FakeSite
    beforeEach(() => {
      fake = new FakeSite({ BOS: ['Jaylen Brown'], LAL: ['Jordan Poole', 'Chris Paul'] })
      registerSiteWindow(() => fake.window)
    })
    afterEach(() => {
      registerSiteWindow(null)
      fake.destroy()
    })

    it('a roster query expands the team on the site, with no error line', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('Boston roster', loaded, dispatch)
      expect(fake.route).toBe('/teams')
      expect(fake.expandedTeam).toBe('BOS')
      expect(events.every((e) => e.type !== 'BOT_MESSAGE' || !e.isError)).toBe(true)
    })

    it('a player query opens the player popup on the site', async () => {
      const { dispatch } = capture()
      await handleUserMessage('who is Jordan Poole', loaded, dispatch)
      expect(fake.route).toBe('/players')
      expect(fake.openedPlayer).toBe('Jordan Poole')
    })

    it('free agents and salary cap navigate their pages', async () => {
      const { dispatch } = capture()
      await handleUserMessage('show free agents', loaded, dispatch)
      expect(fake.route).toBe('/players')
      expect(fake.freeAgentsFilter).toBe(true)
      await handleUserMessage('salary cap', loaded, dispatch)
      expect(fake.route).toBe('/salary-cap')
    })

    it('notes that the builder left when a view navigates mid-draft', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('who is Jordan Poole', withTrade, dispatch)
      const note = events.filter((e) => e.type === 'BOT_MESSAGE').at(-1)
      expect(note?.type === 'BOT_MESSAGE' && note.text).toContain('rebuilds on your next trade action')
    })

    it('"show the trade" re-projects the draft into the real builder', async () => {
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
      const { dispatch } = capture()
      await handleUserMessage('show the trade', state, dispatch)
      expect(fake.route).toBe('/')
      expect(fake.selected).toEqual(['BOS', 'LAL'])
      expect(fake.sending.get('BOS')).toEqual(['Jaylen Brown'])
    })
  })

  describe('conversational trade context', () => {
    const focused: AppState = { ...loaded, chatFocus: 'trade' }

    it('bare player name WITHOUT context shows the player', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('Jordan Poole', loaded, dispatch)
      const reply = events[1]
      expect(reply.type).toBe('BOT_MESSAGE')
      if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('Jordan Poole')
      expect(events.some((e) => e.type === 'TRADE_PROPOSED')).toBe(false)
    })

    it('bare team name WITHOUT context shows the roster (and selects the team)', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('boston', loaded, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TEAM_SELECTED', 'BOT_MESSAGE'])
    })

    it('two bare names WITHOUT context only OFFER the trade; "yes" builds it', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('brown and poole', loaded, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'BOT_MESSAGE', 'SUGGESTION_OFFERED'])
      const offered = events[2]
      expect(offered.type === 'SUGGESTION_OFFERED' && offered.corrected).toBe(
        'trade Jaylen Brown for Jordan Poole',
      )
      // accept it
      const next = capture()
      await handleUserMessage('yes', { ...loaded, pendingSuggestion: 'trade Jaylen Brown for Jordan Poole' }, next.dispatch)
      expect(next.events.some((e) => e.type === 'TRADE_PROPOSED')).toBe(true)
    })

    it('bare "trade" opens the trade machine and enters focus', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('trade', loaded, dispatch)
      expect(events.some((e) => e.type === 'TRADE_MACHINE_OPENED')).toBe(true)
      const guidance = events.filter((e) => e.type === 'BOT_MESSAGE').at(-1)
      expect(guidance?.type === 'BOT_MESSAGE' && guidance.text).toContain('trade machine is open')
    })

    it('"trade" with a draft summarizes it and does not re-narrate OPENED when focused', async () => {
      const state: AppState = {
        ...withTrade,
        chatFocus: 'trade',
        tradeDraft: {
          sides: [
            { teamId: 2, playersOut: [players.jaylenBrown.id], picksOut: [] },
            { teamId: 14, playersOut: [], picksOut: [] },
          ],
          lastValidation: null,
        },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('trade', state, dispatch)
      expect(events.some((e) => e.type === 'TRADE_MACHINE_OPENED')).toBe(false)
      const reply = events.find((e) => e.type === 'BOT_MESSAGE')
      expect(reply?.type === 'BOT_MESSAGE' && reply.text).toContain('Jaylen Brown')
    })

    it('IN focus with no draft, two names become the trade (atomic + auto-validate)', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('brown and poole', focused, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_PROPOSED', 'TRADE_VALIDATED'])
      const proposed = events[1]
      if (proposed.type === 'TRADE_PROPOSED') {
        expect(proposed.sides[0]).toEqual({ teamId: 2, playersOut: [players.jaylenBrown.id], picksOut: [] })
        expect(proposed.sides[1]).toEqual({ teamId: 14, playersOut: [players.jordanPoole.id], picksOut: [] })
      }
    })

    it('IN focus, same-team names clarify instead of guessing', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('poole and chris paul', focused, dispatch)
      const reply = events[1]
      expect(reply.type).toBe('BOT_MESSAGE')
      if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain("couldn't tell which two teams")
      expect(events.some((e) => e.type === 'TRADE_PROPOSED')).toBe(false)
    })

    it('with a DRAFT open, names add per-asset (wrong-team refusal does not block the rest)', async () => {
      const outsider = makePlayer({ id: 777, name: 'Kevin Durant', teamId: 55, teamName: 'Suns' })
      const state: AppState = { ...withTrade, players: [...allPlayers, outsider] }
      const { events, dispatch } = capture()
      await handleUserMessage('durant and poole', state, dispatch)
      const refusal = events.find((e) => e.type === 'BOT_MESSAGE')
      expect(refusal?.type === 'BOT_MESSAGE' && refusal.text).toContain("isn't part of this trade")
      expect(events.filter((e) => e.type === 'TRADE_ASSET_ADDED')).toHaveLength(1)
      const added = events.find((e) => e.type === 'TRADE_ASSET_ADDED')
      if (added?.type === 'TRADE_ASSET_ADDED') expect(added.asset.id).toBe(players.jordanPoole.id)
    })

    it('IN focus with no draft, two team names start the trade', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('celtics and lakers', focused, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_STARTED'])
    })

    it('two team names WITHOUT context only offer to start', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('celtics and lakers', loaded, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'BOT_MESSAGE', 'SUGGESTION_OFFERED'])
      const offered = events[2]
      expect(offered.type === 'SUGGESTION_OFFERED' && offered.corrected).toContain('start a trade between')
    })

    it('bare near-miss WITHOUT context offers the player view via "yes"', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('pual', loaded, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'BOT_MESSAGE', 'SUGGESTION_OFFERED'])
      const offered = events[2]
      expect(offered.type === 'SUGGESTION_OFFERED' && offered.corrected).toBe('Chris Paul')
    })
  })

  it('view intents stay silent about the GUI when no site frame exists (tests, boot)', async () => {
    const { events, dispatch } = capture()
    await handleUserMessage('Boston roster', loaded, dispatch)
    expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TEAM_SELECTED', 'BOT_MESSAGE'])
  })

  it('falls back to a help hint on unrecognized input', async () => {
    const { events, dispatch } = capture()
    await handleUserMessage('bake me a cake', loaded, dispatch)
    const reply = events[1]
    expect(reply.type).toBe('BOT_MESSAGE')
    if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain('help')
  })

  describe('Req 1: single bare name in trade context asks trade-or-info', () => {
    const focused: AppState = { ...loaded, chatFocus: 'trade' }

    it('a single clean bare name (no draft) asks instead of guessing', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('poole', focused, dispatch)
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'PLAYER_MENTIONED',
        'INTENT_CHOICE_OFFERED',
        'BOT_MESSAGE',
      ])
      const offered = events[2]
      if (offered.type === 'INTENT_CHOICE_OFFERED') expect(offered.choice.player.id).toBe(players.jordanPoole.id)
      const reply = events[3]
      if (reply.type === 'BOT_MESSAGE') {
        expect(reply.text).toContain('Jordan Poole')
        expect(reply.text).toContain('trade')
        expect(reply.text).toContain('info')
      }
    })

    it('replying "trade" with no draft yet seeds side A and waits for the other side', async () => {
      const state: AppState = {
        ...focused,
        pendingIntentChoice: { player: players.jordanPoole, raw: 'poole' },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('trade', state, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'INTENT_CHOICE_CLEARED', 'TRADE_SEED_STARTED'])
      const seeded = events[2]
      if (seeded.type === 'TRADE_SEED_STARTED') {
        expect(seeded.seed).toEqual({ teamId: players.jordanPoole.teamId, player: players.jordanPoole })
      }
    })

    it('replying "info" shows the player card without touching the trade', async () => {
      const state: AppState = {
        ...focused,
        pendingIntentChoice: { player: players.jordanPoole, raw: 'poole' },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('info', state, dispatch)
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'INTENT_CHOICE_CLEARED',
        'BOT_MESSAGE',
        'PLAYER_MENTIONED',
      ])
      expect(events.some((e) => e.type === 'TRADE_SEED_STARTED' || e.type === 'TRADE_ASSET_ADDED')).toBe(false)
    })

    it('replying "trade" with a draft already open adds the player and revalidates', async () => {
      const state: AppState = { ...withTrade, pendingIntentChoice: { player: players.jordanPoole, raw: 'poole' } }
      const { events, dispatch } = capture()
      await handleUserMessage('trade', state, dispatch)
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'INTENT_CHOICE_CLEARED',
        'TRADE_ASSET_ADDED',
        'PLAYER_MENTIONED',
        'TRADE_VALIDATED',
      ])
    })

    it('any other reply discards the choice and is processed normally', async () => {
      const state: AppState = {
        ...focused,
        pendingIntentChoice: { player: players.jordanPoole, raw: 'poole' },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('show teams', state, dispatch)
      expect(events[1]).toMatchObject({ type: 'INTENT_CHOICE_CLEARED' })
      expect(events.some((e) => e.type === 'TRADE_SEED_STARTED' || e.type === 'TRADE_ASSET_ADDED')).toBe(false)
    })

    it('naming a different single player replaces a pending seed instead of combining with it', async () => {
      const state: AppState = {
        ...focused,
        pendingTradeSeed: { teamId: players.jaylenBrown.teamId, player: players.jaylenBrown },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('poole', state, dispatch)
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'TRADE_SEED_CLEARED',
        'PLAYER_MENTIONED',
        'INTENT_CHOICE_OFFERED',
        'BOT_MESSAGE',
      ])
    })

    it('a resolvable second team completes a pending seed into a real two-sided trade', async () => {
      const state: AppState = {
        ...focused,
        pendingTradeSeed: { teamId: players.jaylenBrown.teamId, player: players.jaylenBrown },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('lakers', state, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_PROPOSED', 'TRADE_VALIDATED'])
      const proposed = events[1]
      if (proposed.type === 'TRADE_PROPOSED') {
        expect(proposed.sides[0]).toEqual({
          teamId: players.jaylenBrown.teamId,
          playersOut: [players.jaylenBrown.id],
          picksOut: [],
        })
        expect(proposed.sides[1]).toEqual({ teamId: players.jordanPoole.teamId, playersOut: [], picksOut: [] })
      }
    })
  })

  describe('Req 2: two foreign names while a draft is open clear and rebuild', () => {
    it('two players from unrelated teams clear the current draft and start a new one', async () => {
      const outsiderA = makePlayer({ id: 777, name: 'Kevin Durant', teamId: 55, teamName: 'Suns' })
      const outsiderB = makePlayer({ id: 778, name: 'Anthony Edwards', teamId: 79, teamName: 'Wolves' })
      const suns = makeTeam({ id: 55, name: 'Suns', abbreviation: 'PHX', city: 'Phoenix' })
      const wolves = makeTeam({ id: 79, name: 'Wolves', abbreviation: 'MIN', city: 'Minnesota' })
      const state: AppState = {
        ...withTrade,
        players: [...allPlayers, outsiderA, outsiderB],
        teams: [...allTeams, suns, wolves],
      }
      const { events, dispatch } = capture()
      await handleUserMessage('durant and edwards', state, dispatch)
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'TRADE_CLEARED',
        'BOT_MESSAGE',
        'TRADE_PROPOSED',
        'TRADE_VALIDATED',
      ])
      const proposed = events[3]
      if (proposed.type === 'TRADE_PROPOSED') {
        expect(proposed.sides[0]).toEqual({ teamId: 55, playersOut: [outsiderA.id], picksOut: [] })
        expect(proposed.sides[1]).toEqual({ teamId: 79, playersOut: [outsiderB.id], picksOut: [] })
      }
    })

    it('when at least one name matches the current draft, it just adds (negative case)', async () => {
      // Regression: "durant and poole" — durant is foreign but poole is already on one of
      // the current sides, so this must stay a per-asset add, never a clear+rebuild.
      const outsider = makePlayer({ id: 777, name: 'Kevin Durant', teamId: 55, teamName: 'Suns' })
      const state: AppState = { ...withTrade, players: [...allPlayers, outsider] }
      const { events, dispatch } = capture()
      await handleUserMessage('durant and poole', state, dispatch)
      expect(events.some((e) => e.type === 'TRADE_CLEARED')).toBe(false)
      expect(events.filter((e) => e.type === 'TRADE_ASSET_ADDED')).toHaveLength(1)
    })
  })

  describe('Req 3: live validity after every trade mutation', () => {
    it('validates immediately after adding a player via the add_asset intent', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('add Jordan Poole to the trade', withTrade, dispatch)
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'TRADE_ASSET_ADDED',
        'PLAYER_MENTIONED',
        'TRADE_VALIDATED',
      ])
    })

    it('validates immediately after removing a player', async () => {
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
      await handleUserMessage('remove Jaylen Brown from the trade', state, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_ASSET_REMOVED', 'TRADE_VALIDATED'])
    })

    it('validates immediately after adding a pick', async () => {
      const state: AppState = { ...withTrade, draftPicks: [makePick()] }
      const { events, dispatch } = capture()
      await handleUserMessage('add the 2027 first round pick', state, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_ASSET_ADDED', 'TRADE_VALIDATED'])
    })

    it('validates immediately after removing a pick (previously unwired)', async () => {
      const state: AppState = {
        ...withTrade,
        draftPicks: [makePick()],
        tradeDraft: {
          sides: [
            { teamId: 2, playersOut: [], picksOut: [makePick().id] },
            { teamId: 14, playersOut: [], picksOut: [] },
          ],
          lastValidation: null,
        },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('remove the 2027 first round pick', state, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_ASSET_REMOVED', 'TRADE_VALIDATED'])
      const removed = events[1]
      if (removed.type === 'TRADE_ASSET_REMOVED') expect(removed.asset.type).toBe('pick')
    })
  })

  describe('Req 4: bounded conversational memory', () => {
    it('"remove him" falls back to the last-mentioned player', async () => {
      const state: AppState = {
        ...withTrade,
        tradeDraft: {
          sides: [
            { teamId: 2, playersOut: [players.jaylenBrown.id], picksOut: [] },
            { teamId: 14, playersOut: [], picksOut: [] },
          ],
          lastValidation: null,
        },
        lastMentionedPlayer: players.jaylenBrown,
      }
      const { events, dispatch } = capture()
      await handleUserMessage('remove him', state, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_ASSET_REMOVED', 'TRADE_VALIDATED'])
      const removed = events[1]
      if (removed.type === 'TRADE_ASSET_REMOVED') expect(removed.asset.id).toBe(players.jaylenBrown.id)
    })

    it('"remove him" with no last-mentioned player asks instead of guessing', async () => {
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
      await handleUserMessage('remove him', state, dispatch)
      expect(events.some((e) => e.type === 'TRADE_ASSET_REMOVED')).toBe(false)
      const reply = events[1]
      expect(reply.type).toBe('BOT_MESSAGE')
      if (reply.type === 'BOT_MESSAGE') expect(reply.text).toContain("couldn't find a player")
    })

    it('a plain "undo" removes the last added asset', async () => {
      const state: AppState = {
        ...withTrade,
        tradeDraft: {
          sides: [
            { teamId: 2, playersOut: [players.jaylenBrown.id], picksOut: [] },
            { teamId: 14, playersOut: [], picksOut: [] },
          ],
          lastValidation: null,
        },
        lastAddedAsset: {
          fromTeamId: 2,
          asset: { type: 'player', id: players.jaylenBrown.id, label: 'Jaylen Brown' },
        },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('undo', state, dispatch)
      expect(events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_ASSET_REMOVED', 'TRADE_VALIDATED'])
    })

    it('"undo" with nothing to undo falls through without guessing', async () => {
      const { events, dispatch } = capture()
      await handleUserMessage('undo', withTrade, dispatch)
      expect(events.some((e) => e.type === 'TRADE_ASSET_REMOVED')).toBe(false)
    })

    it('"no, I meant X" swaps the last added player for the named replacement', async () => {
      const state: AppState = {
        ...withTrade,
        tradeDraft: {
          sides: [
            { teamId: 2, playersOut: [], picksOut: [] },
            { teamId: 14, playersOut: [players.jordanPoole.id], picksOut: [] },
          ],
          lastValidation: null,
        },
        lastAddedAsset: {
          fromTeamId: 14,
          asset: { type: 'player', id: players.jordanPoole.id, label: 'Jordan Poole' },
        },
      }
      const { events, dispatch } = capture()
      await handleUserMessage('No, I meant Chris Paul', state, dispatch)
      expect(events.map((e) => e.type)).toEqual([
        'USER_MESSAGE',
        'TRADE_ASSET_REMOVED',
        'TRADE_ASSET_ADDED',
        'PLAYER_MENTIONED',
        'TRADE_VALIDATED',
        'BOT_MESSAGE',
      ])
      const removed = events[1]
      const added = events[2]
      if (removed.type === 'TRADE_ASSET_REMOVED') expect(removed.asset.id).toBe(players.jordanPoole.id)
      if (added.type === 'TRADE_ASSET_ADDED') expect(added.asset.id).toBe(players.chrisPaul.id)
    })
  })
})
