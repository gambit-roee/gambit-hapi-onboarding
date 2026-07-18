// Phase A basic tests (plan/TESTS.md): known domain events / data shapes render their
// expected template strings — and raw JSON never reaches the user.

import { describe, expect, it } from 'vitest'
import { narrate } from '../../src/chat/narrator'
import * as templates from '../../src/chat/templates'
import { makePlayer, players, salaryCapFixture, teams, validationResultFixture } from '../fixtures'
import type { PendingSignAction } from '../../src/state/types'

const pendingFixture: PendingSignAction = {
  kind: 'sign_player',
  playerId: 17500,
  playerName: 'Malik Beasley',
  teamName: 'Pistons',
  tierLabel: 'Veteran Minimum',
  years: 2,
  firstYearSalary: 3_300_000,
  snapshot: { signingStatus: 'free-agent', teamId: 5 },
}

describe('templates', () => {
  it('formats money compactly', () => {
    expect(templates.fmtMoney(53_000_000)).toBe('$53.0M')
    expect(templates.fmtMoney(3_500)).toBe('$4K')
    expect(templates.fmtMoney(-1_200_000)).toBe('-$1.2M')
  })

  it('renders a salary cap summary as readable text', () => {
    const text = templates.salaryCap(salaryCapFixture)
    expect(text).toContain('2026-27')
    expect(text).toContain('$165.0M')
    expect(text).not.toContain('{')
  })

  it('renders a roster as readable text', () => {
    const text = templates.roster(teams.celtics, [players.jaylenBrown])
    expect(text).toContain('Boston Celtics')
    expect(text).toContain('Jaylen Brown')
    expect(text).not.toContain('{')
  })

  it('renders a validation result with violation bullets', () => {
    const text = templates.validationResult(validationResultFixture)
    expect(text).toContain('NOT legal')
    expect(text).toContain('• Violation: Boston Celtics are over the cap')
    expect(text).not.toContain('{')
  })

  it('renders a free-agent player card without contract figures', () => {
    const text = templates.playerCard(makePlayer({ signingStatus: 'free-agent', salary: 0 }))
    expect(text).toContain('Free agent')
  })

  it('falls back to structured details for unrecognized error codes, without guessing', () => {
    const { text, details } = templates.apiError({
      code: 'weird_upstream_thing',
      message: 'boom',
      details: { hint: 42 },
    })
    expect(text).toContain('weird_upstream_thing')
    expect(text).toContain('boom')
    expect(details).toContain('42')
  })

  it('uses friendly phrasing for known error codes', () => {
    const { text } = templates.apiError({ code: 'network_error', message: 'x', details: null })
    expect(text).toContain("couldn't reach bball-gm.com")
  })
})

describe('narrate', () => {
  it('narrates a completed signing', () => {
    const text = narrate({
      type: 'PLAYER_SIGNED',
      pending: pendingFixture,
      refreshedPlayers: [],
      effectivePlayers: [],
      refreshedTeams: [],
      source: 'chat',
    })
    expect(text).toBe(
      'Signed Malik Beasley with the Pistons — 2 yrs, $3.3M first-year salary (Veteran Minimum).',
    )
  })

  it('narrates a pending confirmation card', () => {
    const text = narrate({ type: 'PENDING_SIGN_CREATED', pending: pendingFixture, source: 'ui' })
    expect(text).toContain('Confirmation needed')
    expect(text).toContain('Malik Beasley')
  })

  it('narrates trade start with both team labels', () => {
    const text = narrate({
      type: 'TRADE_STARTED',
      teamA: { id: 2, label: 'Boston Celtics' },
      teamB: { id: 14, label: 'Los Angeles Lakers' },
      source: 'ui',
    })
    expect(text).toBe('Trade started between the Boston Celtics and the Los Angeles Lakers.')
  })

  it('returns null for events with no narration line', () => {
    expect(narrate({ type: 'USER_MESSAGE', text: 'hi' })).toBeNull()
  })
})
