// Phase A tests for the site bridge: schema validation, trade/signing writes, the
// effective-player overlay, and change diffing. All offline (jsdom localStorage).

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acknowledgeExternalWrite,
  applySiteStateToPlayers,
  applyTradeToSite,
  COMMITTED_TRADES_KEY,
  diffSiteState,
  readSiteState,
  recordSigningOnSite,
  SIGNED_FAS_KEY,
  subscribeSiteChanges,
  type SiteState,
} from '../../src/services/siteBridge'
import { ApiError } from '../../src/services/bballGmClient'
import type { TradeDraft } from '../../src/types/domain'
import { allTeams, players } from '../fixtures'

const emptySite: SiteState = {
  committedTrades: { playerTeam: {}, pickTeam: {} },
  signedFAs: [],
  salaryOverrides: {},
}

beforeEach(() => localStorage.clear())

const draft: TradeDraft = {
  sides: [
    { teamId: 2, playersOut: [16991], picksOut: [301] },
    { teamId: 14, playersOut: [17329], picksOut: [] },
  ],
  lastValidation: null,
}

describe('readSiteState', () => {
  it('returns empty state when nothing is stored', () => {
    expect(readSiteState()).toEqual(emptySite)
  })

  it('throws a normalized error on unrecognized stored shapes — and never writes', () => {
    localStorage.setItem(COMMITTED_TRADES_KEY, JSON.stringify({ totally: 'different' }))
    expect(() => readSiteState()).toThrowError(ApiError)
    try {
      readSiteState()
    } catch (e) {
      expect((e as ApiError).code).toBe('site_schema_mismatch')
    }
  })
})

describe('applyTradeToSite', () => {
  it("writes the site's playerTeam/pickTeam mapping for both sides", () => {
    applyTradeToSite(draft)
    expect(JSON.parse(localStorage.getItem(COMMITTED_TRADES_KEY)!)).toEqual({
      playerTeam: { '16991': 14, '17329': 2 },
      pickTeam: { '301': 14 },
    })
  })

  it('merges with existing committed trades instead of replacing them', () => {
    localStorage.setItem(
      COMMITTED_TRADES_KEY,
      JSON.stringify({ playerTeam: { '555': 7 }, pickTeam: {} }),
    )
    applyTradeToSite(draft)
    const stored = JSON.parse(localStorage.getItem(COMMITTED_TRADES_KEY)!)
    expect(stored.playerTeam['555']).toBe(7)
    expect(stored.playerTeam['16991']).toBe(14)
  })

  it('refuses to write over a corrupted key', () => {
    localStorage.setItem(COMMITTED_TRADES_KEY, 'not json')
    expect(() => applyTradeToSite(draft)).toThrowError(ApiError)
    expect(localStorage.getItem(COMMITTED_TRADES_KEY)).toBe('not json')
  })
})

describe('recordSigningOnSite', () => {
  const record = {
    playerId: 17500,
    playerName: 'Malik Beasley',
    originalTeamId: 5,
    signingTeamId: 5,
    salary: 3_300_000,
    contractYears: 2,
    contractType: 'Veteran Minimum',
  }

  it('appends a signing record', () => {
    recordSigningOnSite(record)
    expect(JSON.parse(localStorage.getItem(SIGNED_FAS_KEY)!)).toEqual([record])
  })

  it('is idempotent per player', () => {
    recordSigningOnSite(record)
    recordSigningOnSite(record)
    expect(JSON.parse(localStorage.getItem(SIGNED_FAS_KEY)!)).toHaveLength(1)
  })
})

describe('applySiteStateToPlayers', () => {
  it('moves committed-trade players to their new team', () => {
    const site: SiteState = {
      ...emptySite,
      committedTrades: { playerTeam: { '16991': 14 }, pickTeam: {} },
    }
    const effective = applySiteStateToPlayers([players.jaylenBrown], allTeams, site)
    expect(effective[0]).toMatchObject({ id: 16991, teamId: 14, teamName: 'Lakers' })
  })

  it('activates signed free agents with their new contract', () => {
    const site: SiteState = {
      ...emptySite,
      signedFAs: [
        {
          playerId: 17500,
          playerName: 'Malik Beasley',
          originalTeamId: 5,
          signingTeamId: 2,
          salary: 3_300_000,
          contractYears: 2,
          contractType: 'Veteran Minimum',
        },
      ],
    }
    const effective = applySiteStateToPlayers([players.freeAgent], allTeams, site)
    expect(effective[0]).toMatchObject({
      signingStatus: 'active',
      teamId: 2,
      teamName: 'Celtics',
      salary: 3_300_000,
    })
  })

  it('leaves untouched players untouched', () => {
    expect(applySiteStateToPlayers([players.chrisPaul], allTeams, emptySite)[0]).toEqual(
      players.chrisPaul,
    )
  })
})

describe('diffSiteState', () => {
  const teamLabel = (id: number) => `Team${id}`
  const playerLabel = (id: number) => `Player${id}`

  it('describes a committed trade', () => {
    const next: SiteState = {
      ...emptySite,
      committedTrades: { playerTeam: { '16991': 14 }, pickTeam: {} },
    }
    const changes = diffSiteState(emptySite, next, teamLabel, playerLabel)
    expect(changes).toEqual([
      { kind: 'trade_committed', description: 'a trade was committed: Player16991 → Team14' },
    ])
  })

  it('describes a new signing and an undone signing', () => {
    const signed: SiteState = {
      ...emptySite,
      signedFAs: [
        {
          playerId: 1,
          playerName: 'Some Guy',
          originalTeamId: 3,
          signingTeamId: 2,
          salary: 1,
          contractYears: 1,
          contractType: 'min',
        },
      ],
    }
    expect(diffSiteState(emptySite, signed, teamLabel, playerLabel)).toEqual([
      { kind: 'player_signed', description: 'Some Guy was signed by Team2' },
    ])
    expect(diffSiteState(signed, emptySite, teamLabel, playerLabel)).toEqual([
      { kind: 'signing_undone', description: 'the signing of Some Guy was undone' },
    ])
  })

  it('collapses a full wipe into a single reset narration', () => {
    const populated: SiteState = {
      committedTrades: { playerTeam: { '1': 2, '3': 4 }, pickTeam: {} },
      signedFAs: [],
      salaryOverrides: {},
    }
    const changes = diffSiteState(populated, emptySite, teamLabel, playerLabel)
    expect(changes).toEqual([
      { kind: 'site_reset', description: 'the league was reset to its original state' },
    ])
  })

  it('reports nothing when states are equal', () => {
    expect(diffSiteState(emptySite, emptySite, teamLabel, playerLabel)).toEqual([])
  })
})

describe('subscribeSiteChanges + acknowledgeExternalWrite', () => {
  const teamLabel = (id: number) => `Team${id}`
  const playerLabel = (id: number) => players.jordanPoole.id === id ? 'Jordan Poole' : id === 16991 ? 'Jaylen Brown' : `player #${id}`

  it('stays quiet about writes we acknowledged, but still reports later genuine changes', async () => {
    vi.useFakeTimers()
    try {
      const seen: string[][] = []
      const unsubscribe = subscribeSiteChanges(
        (changes) => seen.push(changes.map((c) => c.description)),
        { teamLabel, playerLabel },
        50,
      )

      // A write made through the site's own code (e.g. siteDriver clicking "Keep Trade"),
      // acknowledged by us: the poller must not narrate it.
      localStorage.setItem(COMMITTED_TRADES_KEY, JSON.stringify({ playerTeam: { '16991': 14 }, pickTeam: {} }))
      acknowledgeExternalWrite()
      await vi.advanceTimersByTimeAsync(200)
      expect(seen).toEqual([])

      // A later genuine site-side change reports ONLY itself — not our earlier write.
      localStorage.setItem(
        COMMITTED_TRADES_KEY,
        JSON.stringify({ playerTeam: { '16991': 14, '17329': 2 }, pickTeam: {} }),
      )
      await vi.advanceTimersByTimeAsync(200)
      expect(seen).toHaveLength(1)
      expect(seen[0].join(' ')).toContain('Jordan Poole')
      expect(seen[0].join(' ')).not.toContain('Jaylen Brown')

      unsubscribe()
    } finally {
      vi.useRealTimers()
    }
  })
})
