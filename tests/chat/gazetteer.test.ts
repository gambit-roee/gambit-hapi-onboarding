// Phase A basic tests (plan/TESTS.md): exact player/team names resolve to the right entity.

import { describe, expect, it } from 'vitest'
import { normalize, resolvePlayer, resolveTeam, resolveTeams } from '../../src/chat/gazetteer'
import { gazetteerFixture, players, teams } from '../fixtures'

describe('normalize', () => {
  it('lowercases, strips accents and punctuation', () => {
    expect(normalize('  Nikola Jokić!! ')).toBe('nikola jokic')
  })
})

describe('resolvePlayer', () => {
  it('resolves an exact full name', () => {
    const res = resolvePlayer(gazetteerFixture, 'sign Jaylen Brown please')
    expect(res).toEqual({ status: 'found', entity: players.jaylenBrown })
  })

  it('resolves a unique last name', () => {
    const res = resolvePlayer(gazetteerFixture, 'who is poole')
    expect(res).toEqual({ status: 'found', entity: players.jordanPoole })
  })

  it('never auto-picks on a typo — returns suggestions only', () => {
    const res = resolvePlayer(gazetteerFixture, 'show jaylin brwon')
    expect(res.status).not.toBe('found')
  })
})

describe('resolveTeam', () => {
  it('resolves by team name', () => {
    expect(resolveTeam(gazetteerFixture, 'show the Celtics')).toEqual({
      status: 'found',
      entity: teams.celtics,
    })
  })

  it('resolves by city', () => {
    expect(resolveTeam(gazetteerFixture, 'Boston roster')).toEqual({
      status: 'found',
      entity: teams.celtics,
    })
  })

  it('resolves by abbreviation', () => {
    expect(resolveTeam(gazetteerFixture, "who's on LAL")).toEqual({
      status: 'found',
      entity: teams.lakers,
    })
  })
})

describe('resolveTeams', () => {
  it('finds every distinct team mentioned in one message', () => {
    const found = resolveTeams(gazetteerFixture, 'start a trade between the Celtics and the Lakers')
    expect(found).toEqual([teams.celtics, teams.lakers])
  })
})
