// Fluency tests for the trade conversation: many diverse, multi-turn scenarios (adding via
// pronoun, removing via pronoun, undo, one-message corrections, jumping between teams and
// players, foreign-name clear+rebuild) run through the REAL reducer so `state.messages` and
// `state.tradeDraft` are exactly what a user would see — not just raw dispatched events.
//
// The central invariant checked after EVERY validation in EVERY scenario: whatever the mock
// "site" (the /trades/validate endpoint) was actually asked to validate must be identical to
// the CURRENT trade the chat is showing at that moment, and the chat's narrated legal/illegal
// explanation must be exactly the site's own explanation — never stale, never guessed.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { handleUserMessage } from '../../src/chat/controller'
import { appReducer } from '../../src/state/appReducer'
import { narrate } from '../../src/chat/narrator'
import { API_BASE } from '../../src/services/bballGmClient'
import { initialState, type AppEvent, type AppState } from '../../src/state/types'
import { server } from '../mocks/server'
import { allPlayers, allTeams, makePlayer, makeTeam, salaryCapFixture } from '../fixtures'
import type { TradeValidationRequest, TradeValidationResult } from '../../src/types/domain'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

// --- Extra cross-team fixtures (jumping between teams needs more than Celtics/Lakers) ---

const suns = makeTeam({ id: 55, name: 'Suns', abbreviation: 'PHX', city: 'Phoenix' })
const wolves = makeTeam({ id: 79, name: 'Wolves', abbreviation: 'MIN', city: 'Minnesota' })
const warriors = makeTeam({ id: 30, name: 'Warriors', abbreviation: 'GSW', city: 'Golden State' })

const durant = makePlayer({ id: 777, name: 'Kevin Durant', teamId: 55, teamName: 'Suns', salary: 45_000_000 })
const edwards = makePlayer({ id: 778, name: 'Anthony Edwards', teamId: 79, teamName: 'Wolves', salary: 40_000_000 })
const curry = makePlayer({ id: 779, name: 'Steph Curry', teamId: 30, teamName: 'Warriors', salary: 48_000_000 })

const ALL_TEAMS = [...allTeams, suns, wolves, warriors]
const ALL_PLAYERS = [...allPlayers, durant, edwards, curry]

const baseState: AppState = {
  ...initialState,
  loading: false,
  teams: ALL_TEAMS,
  players: ALL_PLAYERS,
  salaryCap: salaryCapFixture,
}

const salaryById = new Map(ALL_PLAYERS.map((p) => [p.id, p.salary]))
const teamNameById = new Map(ALL_TEAMS.map((t) => [t.id, t.name]))

// --- The mock "site": a deterministic, real-ish salary-matching rule driven ENTIRELY by
// what's in the POSTed request body — never by the test's own bookkeeping. Its summary
// encodes exactly which player/pick ids it was asked about, in the same shape as the trade
// currently shown in chat, so a staleness bug (validating the wrong draft) is impossible to
// miss: the encoded identity would simply stop matching `state.tradeDraft.sides`.

function encodeTradeIdentity(sides: { teamId: number; playersOut: number[]; picksOut: number[] }[]): string {
  return sides
    .map(
      (s) =>
        `${s.teamId}:[players ${[...s.playersOut].sort((a, b) => a - b).join(',')}; picks ${[...s.picksOut]
          .sort((a, b) => a - b)
          .join(',')}]`,
    )
    .join(' | ')
}

function installSiteValidationMock(): void {
  server.use(
    http.post(`${API_BASE}/trades/validate`, async ({ request }) => {
      const body = (await request.json()) as TradeValidationRequest
      const sidesShape = body.teams.map((t) => ({
        teamId: t.teamId,
        playersOut: t.sendingPlayerIds,
        picksOut: t.sendingPickIds,
      }))
      const teamsResult = body.teams.map((t) => {
        const salaryOut = t.sendingPlayerIds.reduce((sum, id) => sum + (salaryById.get(id) ?? 0), 0)
        const salaryIn = t.receivingPlayerIds.reduce((sum, id) => sum + (salaryById.get(id) ?? 0), 0)
        // Simplified real-ish CBA-style rule: incoming salary can't exceed outgoing salary
        // by more than 25% + a small allowance.
        const allowed = salaryOut * 1.25 + 250_000
        const isValid = salaryIn <= allowed
        return {
          teamId: t.teamId,
          teamName: teamNameById.get(t.teamId) ?? `Team #${t.teamId}`,
          salaryOut,
          salaryIn,
          netSalaryChange: salaryIn - salaryOut,
          isValid,
          violations: isValid ? [] : [`incoming salary exceeds the allowed ${Math.round(allowed)}`],
          allowances: [],
          newTotalSalary: salaryIn,
          newCapStatus: isValid ? 'OK' : 'Over',
        }
      })
      const result: TradeValidationResult = {
        isValid: teamsResult.every((t) => t.isValid),
        teams: teamsResult,
        summary: `SITE SAYS: ${encodeTradeIdentity(sidesShape)}`,
        appliedRules: ['test-mock salary rule'],
      }
      return HttpResponse.json(result)
    }),
  )
}

// --- Conversation harness: threads the REAL reducer turn-to-turn, so `state.messages` and
// `state.tradeDraft` are exactly what the app (and a user) would see after each message. ---

interface Turn {
  text: string
  events: AppEvent[]
  state: AppState
}

async function say(state: AppState, text: string): Promise<Turn> {
  const events: AppEvent[] = []
  const dispatch = (e: AppEvent) => events.push(e)
  await handleUserMessage(text, state, dispatch)
  const next = events.reduce(appReducer, state)
  return { text, events, state: next }
}

// The central invariant: if this turn produced a validation, the mock's encoded identity of
// what it was asked to validate must equal the CURRENT trade draft shown in chat, and the
// chat's own narrated message must carry the site's exact legal/illegal explanation.
function assertSiteAndChatAgree(turn: Turn): TradeValidationResult | null {
  const validated = turn.events.find((e): e is Extract<AppEvent, { type: 'TRADE_VALIDATED' }> =>
    e.type === 'TRADE_VALIDATED',
  )
  if (!validated) return null

  const draft = turn.state.tradeDraft
  expect(draft, `after "${turn.text}" a validation happened but there is no draft`).not.toBeNull()
  const currentIdentity = encodeTradeIdentity(draft!.sides)
  expect(
    validated.result.summary,
    `after "${turn.text}" the site was validated against a different trade than the chat is showing`,
  ).toBe(`SITE SAYS: ${currentIdentity}`)

  // The chat's OWN rendered message (via the real reducer + narrator) must show the exact
  // legal/illegal verdict and summary the mocked site returned — not a stale one. Located by
  // its exact narration text rather than "the last message", since a follow-up bot reply
  // (e.g. a correction's "swapped X for Y" confirmation) can legitimately be appended after it.
  const expectedNarration = narrate(validated)
  expect(expectedNarration).toContain(validated.result.isValid ? 'legal.' : 'NOT legal.')
  expect(expectedNarration).toContain(validated.result.summary)
  expect(
    turn.state.messages.some((m) => m.text === expectedNarration),
    `after "${turn.text}" the chat never showed the site's own validation explanation verbatim`,
  ).toBe(true)
  // lastValidation on the draft itself must also be this exact result (what "validate the
  // trade" / "show the trade" would echo back later).
  expect(draft!.lastValidation).toEqual(validated.result)
  return validated.result
}

describe('trade chat fluency: site validation and chat explanation always agree', () => {
  it('add him: a pronoun add after viewing a player resolves and validates against the live draft', async () => {
    installSiteValidationMock()
    let t = await say(baseState, 'start a trade between the celtics and the lakers')
    expect(t.events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_STARTED'])

    t = await say(t.state, 'who is jordan poole')
    expect(t.events.some((e) => e.type === 'PLAYER_MENTIONED')).toBe(true)

    t = await say(t.state, 'add him to the trade')
    expect(t.events.map((e) => e.type)).toEqual([
      'USER_MESSAGE',
      'TRADE_ASSET_ADDED',
      'PLAYER_MENTIONED',
      'TRADE_VALIDATED',
    ])
    const added = t.events[1]
    if (added.type === 'TRADE_ASSET_ADDED') expect(added.asset.id).toBe(17329) // Jordan Poole
    assertSiteAndChatAgree(t)
  })

  it('remove him: a pronoun removal validates against the post-removal draft, not the old one', async () => {
    installSiteValidationMock()
    let t = await say(baseState, 'start a trade between the celtics and the lakers')
    t = await say(t.state, 'add jordan poole to the trade') // sets lastMentionedPlayer
    assertSiteAndChatAgree(t)

    t = await say(t.state, 'remove him from the trade') // "him" = Jordan Poole (last mentioned)
    expect(t.events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_ASSET_REMOVED', 'TRADE_VALIDATED'])
    const removed = t.events[1]
    if (removed.type === 'TRADE_ASSET_REMOVED') expect(removed.asset.id).toBe(17329)
    const result = assertSiteAndChatAgree(t)
    // The removed player must be gone from what was actually validated.
    expect(result!.summary).not.toContain('17329')
  })

  it('trying different players mid-trade: undo and a one-message correction both re-validate live', async () => {
    installSiteValidationMock()
    let t = await say(baseState, 'start a trade between the celtics and the lakers')
    t = await say(t.state, 'add jordan poole to the trade') // sets lastAddedAsset
    assertSiteAndChatAgree(t)

    // "actually, no — Chris Paul instead" (correction of the just-added player)
    t = await say(t.state, 'no, I meant chris paul')
    expect(t.events.map((e) => e.type)).toEqual([
      'USER_MESSAGE',
      'TRADE_ASSET_REMOVED',
      'TRADE_ASSET_ADDED',
      'PLAYER_MENTIONED',
      'TRADE_VALIDATED',
      'BOT_MESSAGE',
    ])
    let result = assertSiteAndChatAgree(t)
    expect(result!.summary).toContain('17001') // Chris Paul now in the trade
    expect(result!.summary).not.toContain('17329') // Jordan Poole is gone

    // Add Poole back, then plain "undo" it — must remove exactly the thing just added, not Paul.
    t = await say(t.state, 'add jordan poole to the trade')
    assertSiteAndChatAgree(t)
    t = await say(t.state, 'undo')
    expect(t.events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_ASSET_REMOVED', 'TRADE_VALIDATED'])
    result = assertSiteAndChatAgree(t)
    expect(result!.summary).toContain('17001') // Chris Paul still there
    expect(result!.summary).not.toContain('17329') // Poole undone
  })

  it('jumping between teams and players: a foreign pair clears the old trade and starts a real new one', async () => {
    installSiteValidationMock()
    let t = await say(baseState, 'trade jaylen brown for jordan poole')
    assertSiteAndChatAgree(t)

    // Neither Durant (Suns) nor Edwards (Wolves) belongs to Celtics/Lakers — a hard jump.
    t = await say(t.state, 'durant and edwards')
    expect(t.events.map((e) => e.type)).toEqual([
      'USER_MESSAGE',
      'TRADE_CLEARED',
      'BOT_MESSAGE',
      'TRADE_PROPOSED',
      'TRADE_VALIDATED',
    ])
    let result = assertSiteAndChatAgree(t)
    expect(result!.summary).toContain('777') // Durant
    expect(result!.summary).toContain('778') // Edwards
    expect(result!.summary).not.toContain('17329') // the old trade is really gone

    // A single bare name now seeds a THIRD trade (Warriors, via Curry) — no draft is open
    // yet after the last full proposal only if cleared; here a draft exists, so naming one
    // more clean player asks trade-or-info instead of guessing (Req 1 stays in force).
    t = await say(t.state, 'curry')
    expect(t.events.map((e) => e.type)).toEqual([
      'USER_MESSAGE',
      'PLAYER_MENTIONED',
      'INTENT_CHOICE_OFFERED',
      'BOT_MESSAGE',
    ])
    expect(t.events.some((e) => e.type === 'TRADE_VALIDATED')).toBe(false) // just an ask, nothing validated yet

    t = await say(t.state, 'trade') // reply to the ask — Curry isn't on Suns/Wolves, refused
    expect(t.events.some((e) => e.type === 'BOT_MESSAGE')).toBe(true)
    expect(t.events.some((e) => e.type === 'TRADE_ASSET_ADDED')).toBe(false)

    // Clear out and jump to a brand new one-shot trade between two other teams entirely.
    t = await say(t.state, 'clear the trade')
    expect(t.events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_CLEARED'])

    t = await say(t.state, 'trade curry for edwards')
    expect(t.events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_PROPOSED', 'TRADE_VALIDATED'])
    result = assertSiteAndChatAgree(t)
    expect(result!.summary).toContain('779') // Curry
    expect(result!.summary).toContain('778') // Edwards
    expect(result!.summary).not.toContain('777') // Durant is out of the picture now
  })

  it('a single name with no draft seeds side A, then a second name completes the real trade', async () => {
    installSiteValidationMock()
    let t = await say(baseState, 'trade') // enter trade context, no draft
    expect(t.events.some((e) => e.type === 'TRADE_MACHINE_OPENED')).toBe(true)
    expect(t.events.some((e) => e.type === 'TRADE_VALIDATED')).toBe(false)

    t = await say(t.state, 'jaylen brown') // single clean bare name -> ask
    expect(t.events.map((e) => e.type)).toEqual([
      'USER_MESSAGE',
      'PLAYER_MENTIONED',
      'INTENT_CHOICE_OFFERED',
      'BOT_MESSAGE',
    ])

    t = await say(t.state, 'trade') // reply "trade" -> seeds side A, no draft/validation yet
    expect(t.events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'INTENT_CHOICE_CLEARED', 'TRADE_SEED_STARTED'])
    expect(t.state.tradeDraft).toBeNull()
    expect(t.state.pendingTradeSeed).toEqual({ teamId: 2, player: expect.objectContaining({ id: 16991 }) })

    t = await say(t.state, 'lakers') // second side completes the real two-sided trade
    expect(t.events.map((e) => e.type)).toEqual(['USER_MESSAGE', 'TRADE_PROPOSED', 'TRADE_VALIDATED'])
    const result = assertSiteAndChatAgree(t)
    expect(result!.summary).toContain('16991') // Jaylen Brown
    expect(t.state.pendingTradeSeed).toBeNull()
  })

  it('a long mixed conversation stays in sync at every single validated step', async () => {
    installSiteValidationMock()
    const script = [
      'start a trade between the celtics and the lakers',
      'add jaylen brown to the trade',
      'add jordan poole to the trade',
      'remove jaylen brown from the trade',
      'remove him', // pronoun -> last mentioned was Poole (added, then removal target below)
      'add jordan poole to the trade',
      'no, I meant chris paul', // correction
      'add jaylen brown to the trade',
      'undo', // removes the just-added Jaylen Brown, Chris Paul stays
      'durant and edwards', // jump to a totally new, foreign trade
      'add anthony edwards to the trade', // already in — re-add, then...
      'undo', // ...undo it again
    ]
    let state = baseState
    let validatedCount = 0
    for (const text of script) {
      const turn = await say(state, text)
      const result = assertSiteAndChatAgree(turn)
      if (result) validatedCount += 1
      state = turn.state
    }
    // Sanity: this script was designed to hit validation on most turns — make sure the
    // invariant above was actually exercised many times, not just trivially skipped.
    expect(validatedCount).toBeGreaterThanOrEqual(8)
  })
})
