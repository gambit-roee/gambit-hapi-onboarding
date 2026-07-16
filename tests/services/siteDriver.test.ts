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
  registerSiteWindow,
  syncBuilder,
} from '../../src/services/siteDriver'
import type { TradeDraft } from '../../src/types/domain'
import { allPlayers, allTeams, makePick } from '../fixtures'

interface FakeTeam {
  abbr: string
  landingLabel: string
  menuLabel: string
}

const FAKE_TEAMS: FakeTeam[] = [
  { abbr: 'BOS', landingLabel: '2BOSBoston Celtics56-26', menuLabel: 'BOSBoston Celtics56-26' },
  { abbr: 'LAL', landingLabel: '4LALLos Angeles Lakers53-29', menuLabel: 'LALLos Angeles Lakers53-29' },
]

// Mimics the real builder's contract as recorded in plan/notes.md "Phase 0 spike".
class FakeSite {
  readonly container: HTMLElement
  readonly window: Window
  selected: string[] = []
  sending = new Map<string, string[]>()
  committed = false

  constructor(private rosters: Record<string, string[]>) {
    this.container = document.createElement('div')
    document.body.appendChild(this.container)
    const self = this
    this.window = {
      document,
      location: { replace: () => self.renderLanding() },
    } as unknown as Window
    this.renderLanding()
  }

  destroy(): void {
    this.container.remove()
  }

  renderLanding(): void {
    this.selected = []
    this.sending = new Map()
    this.container.innerHTML = ''
    for (const team of FAKE_TEAMS) {
      const b = document.createElement('button')
      b.textContent = team.landingLabel
      b.onclick = () => {
        this.selected = [team.abbr]
        this.renderBuilder()
      }
      this.container.appendChild(b)
    }
  }

  private renderBuilder(): void {
    this.container.innerHTML = ''
    if (this.selected.length === 1) {
      const wrap = document.createElement('div')
      wrap.className = 'relative'
      const trigger = document.createElement('button')
      trigger.textContent = 'Select team…'
      trigger.onclick = () => {
        const menu = document.createElement('div')
        menu.className = 'absolute'
        for (const team of FAKE_TEAMS.filter((t) => !this.selected.includes(t.abbr))) {
          const b = document.createElement('button')
          b.textContent = team.menuLabel
          b.onclick = () => {
            this.selected = [...this.selected, team.abbr]
            this.renderBuilder()
          }
          menu.appendChild(b)
        }
        wrap.appendChild(menu)
      }
      wrap.appendChild(trigger)
      this.container.appendChild(wrap)
      return
    }
    // two teams selected: roster panels + (when anything is sending) the Keep Trade button
    for (const abbr of this.selected) {
      const panel = document.createElement('section')
      const header = document.createElement('div')
      header.textContent = `${abbr} Total: $190.0M`
      panel.appendChild(header)
      for (const rowText of this.rosters[abbr] ?? []) {
        const row = document.createElement('button')
        const label = document.createElement('span')
        label.textContent = rowText
        row.appendChild(label)
        row.onclick = () => {
          const current = this.sending.get(abbr) ?? []
          this.sending.set(
            abbr,
            current.includes(rowText) ? current.filter((r) => r !== rowText) : [...current, rowText],
          )
          this.renderBuilder()
        }
        panel.appendChild(row)
      }
      const strip = document.createElement('div')
      for (const sent of this.sending.get(abbr) ?? []) {
        const chip = document.createElement('span')
        chip.textContent = `${sent} ×`
        strip.appendChild(chip)
      }
      panel.appendChild(strip)
      const hint = document.createElement('div')
      hint.textContent = 'Click players to add to trade'
      panel.appendChild(hint)
      this.container.appendChild(panel)
    }
    if ([...this.sending.values()].some((list) => list.length > 0)) {
      const keep = document.createElement('button')
      keep.textContent = 'Keep Trade'
      keep.onclick = () => {
        this.committed = true
        this.sending = new Map()
        this.renderBuilder()
      }
      this.container.appendChild(keep)
    }
  }
}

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
