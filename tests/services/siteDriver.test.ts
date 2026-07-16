// Offline tests for the site driver. A FakeSite mimics the real builder's interaction
// contract in jsdom (landing standings buttons → slot dropdown → roster row toggles →
// Keep Trade), so sequencing, verification, latest-wins and fail-loud cleanup are all
// testable without a browser. HONEST BOUNDARY (plan/TESTS.md): whether the real site obeys
// this contract is only verified by the opt-in Playwright e2e — jsdom cannot prove that.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyPlanToBuilder,
  commitViaSiteButton,
  DriverError,
  draftToPlan,
  driverTiming,
  hasSiteWindow,
  registerSiteWindow,
  showPlayerOnSite,
  showPlayersOnSite,
  showSalaryCapOnSite,
  showTeamOnSite,
  showTeamsOnSite,
  syncBuilder,
} from '../../src/services/siteDriver'
import type { TradeDraft } from '../../src/types/domain'
import { allPlayers, allTeams, makePick } from '../fixtures'
import { FakeSite } from '../helpers/fakeSite'

const ctx = {
  players: allPlayers,
  draftPicks: [makePick()], // Celtics-owned 2027 R1 (id 301)
  teams: allTeams,
}

const draft: TradeDraft = {
  sides: [
    { teamId: 2, playersOut: [16991], picksOut: [301] }, // Celtics: Jaylen Brown + own 2027 R1
    { teamId: 14, playersOut: [17329], picksOut: [] }, // Lakers: Jordan Poole
  ],
  lastValidation: null,
}

let fake: FakeSite
const savedTiming = { ...driverTiming }

beforeEach(() => {
  driverTiming.intervalMs = 2
  driverTiming.timeoutMs = 250
  driverTiming.readyTimeoutMs = 250
  fake = new FakeSite({
    BOS: ['Jaylen Brown', '2027 Rd1 — Own'],
    LAL: ['Jordan Poole'],
  })
  registerSiteWindow(() => fake.window)
})

afterEach(() => {
  Object.assign(driverTiming, savedTiming)
  registerSiteWindow(null)
  fake.destroy()
})

describe('draftToPlan', () => {
  it('maps players and picks to visible row text, in side order', () => {
    expect(draftToPlan(draft, ctx)).toEqual({
      teams: [
        { id: 2, abbreviation: 'BOS', name: 'Celtics' },
        { id: 14, abbreviation: 'LAL', name: 'Lakers' },
      ],
      assets: [
        { teamIdx: 0, kind: 'player', matchText: 'Jaylen Brown' },
        { teamIdx: 0, kind: 'pick', matchText: '2027 Rd1 — Own' },
        { teamIdx: 1, kind: 'player', matchText: 'Jordan Poole' },
      ],
    })
  })

  it('labels a pick held away from its original team by the origin nickname', () => {
    const traveled = makePick({ id: 302, originalTeamId: 14, originalTeamName: 'Lakers' })
    const plan = draftToPlan(
      { sides: [{ teamId: 2, playersOut: [], picksOut: [302] }, { teamId: 14, playersOut: [], picksOut: [] }], lastValidation: null },
      { ...ctx, draftPicks: [traveled] },
    )
    expect(plan.assets[0].matchText).toBe('2027 Rd1 — Lakers')
  })

  it('fails loudly on unknown ids instead of clicking blind', () => {
    expect(() =>
      draftToPlan(
        { sides: [{ teamId: 2, playersOut: [999999], picksOut: [] }, { teamId: 14, playersOut: [], picksOut: [] }], lastValidation: null },
        ctx,
      ),
    ).toThrowError(DriverError)
  })
})

describe('applyPlanToBuilder', () => {
  it('replays the full draft into the builder: teams, players, picks', async () => {
    await applyPlanToBuilder(draftToPlan(draft, ctx))
    expect(fake.selected).toEqual(['BOS', 'LAL'])
    expect(fake.sending.get('BOS')).toEqual(['Jaylen Brown', '2027 Rd1 — Own'])
    expect(fake.sending.get('LAL')).toEqual(['Jordan Poole'])
  })

  it('is idempotent — a second replay resets first, never doubles', async () => {
    const plan = draftToPlan(draft, ctx)
    await applyPlanToBuilder(plan)
    await applyPlanToBuilder(plan)
    expect(fake.sending.get('BOS')).toEqual(['Jaylen Brown', '2027 Rd1 — Own'])
  })

  it('resets the builder when the draft is cleared (null plan)', async () => {
    await applyPlanToBuilder(draftToPlan(draft, ctx))
    await applyPlanToBuilder(null)
    expect(fake.selected).toEqual([])
    expect(fake.container.textContent).toContain('Boston Celtics') // back at the landing list
  })

  it('throws a step-named DriverError and cleans up when an anchor is missing', async () => {
    const missing = {
      ...draftToPlan(draft, ctx),
      assets: [{ teamIdx: 0 as const, kind: 'player' as const, matchText: 'Not A Player' }],
    }
    await expect(applyPlanToBuilder(missing)).rejects.toMatchObject({
      name: 'DriverError',
      step: 'add Not A Player',
    })
    // best-effort cleanup: no half-built trade left on screen
    expect(fake.selected).toEqual([])
  })

  it('fails loudly when the site frame is gone', async () => {
    registerSiteWindow(null)
    await expect(applyPlanToBuilder(null)).rejects.toMatchObject({ step: 'site-frame' })
  })
})

describe('commitViaSiteButton', () => {
  it('clicks the site\'s own Keep Trade and waits for the builder to clear', async () => {
    await applyPlanToBuilder(draftToPlan(draft, ctx))
    await commitViaSiteButton()
    expect(fake.committed).toBe(true)
    expect(fake.sending.get('BOS') ?? []).toEqual([])
  })

  it('times out with a DriverError when the button never appears', async () => {
    await applyPlanToBuilder(null) // empty builder → no Keep Trade button
    await expect(commitViaSiteButton()).rejects.toMatchObject({ step: 'find keep trade' })
  })
})

describe('view navigation', () => {
  const bos = { id: 2, abbreviation: 'BOS', name: 'Celtics' }

  it('hasSiteWindow reflects registration', () => {
    expect(hasSiteWindow()).toBe(true)
    registerSiteWindow(null)
    expect(hasSiteWindow()).toBe(false)
  })

  it('showTeamsOnSite navigates to the teams page', async () => {
    await showTeamsOnSite()
    expect(fake.route).toBe('/teams')
  })

  it('showTeamOnSite expands the team card until a roster player is visible', async () => {
    await showTeamOnSite(bos, ['Jaylen Brown'])
    expect(fake.route).toBe('/teams')
    expect(fake.expandedTeam).toBe('BOS')
    expect(fake.container.textContent).toContain('Jaylen Brown')
  })

  it('showPlayerOnSite searches and opens the player popup', async () => {
    await showPlayerOnSite('Jordan Poole')
    expect(fake.route).toBe('/players')
    expect(fake.playerSearch).toBe('Jordan Poole')
    expect(fake.openedPlayer).toBe('Jordan Poole')
  })

  it('showPlayersOnSite applies the Free Agents filter when asked', async () => {
    await showPlayersOnSite(true)
    expect(fake.route).toBe('/players')
    expect(fake.freeAgentsFilter).toBe(true)
  })

  it('showSalaryCapOnSite navigates to the salary-cap page', async () => {
    await showSalaryCapOnSite()
    expect(fake.route).toBe('/salary-cap')
  })

  it('fails loudly with the step name when the target does not exist', async () => {
    await expect(showTeamOnSite({ id: 9, abbreviation: 'XXX', name: 'Nowhere' }, ['Nobody'])).rejects.toMatchObject({
      name: 'DriverError',
      step: 'show XXX',
    })
  })

  it('a view enqueued behind a builder replay runs after it (serialized)', async () => {
    const [replay] = await Promise.all([syncBuilder(draftToPlan(draft, ctx)), showSalaryCapOnSite()])
    expect(replay).toBe('applied')
    expect(fake.sending.get('BOS')).toEqual(['Jaylen Brown', '2027 Rd1 — Own']) // replay landed…
    expect(fake.route).toBe('/salary-cap') // …then the view navigated
  })
})

describe('syncBuilder (latest-wins)', () => {
  it('skips a superseded plan and applies only the newest', async () => {
    const planA = draftToPlan(draft, ctx)
    const planB = draftToPlan(
      { sides: [{ teamId: 2, playersOut: [16991], picksOut: [] }, { teamId: 14, playersOut: [], picksOut: [] }], lastValidation: null },
      ctx,
    )
    const [first, second] = await Promise.all([syncBuilder(planA), syncBuilder(planB)])
    expect(first).toBe('superseded')
    expect(second).toBe('applied')
    expect(fake.sending.get('BOS')).toEqual(['Jaylen Brown'])
    expect(fake.sending.get('LAL') ?? []).toEqual([])
  })
})
