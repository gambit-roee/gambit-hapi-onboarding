// Phase A basic tests (plan/TESTS.md): recognized phrases map to the correct intent.

import { describe, expect, it } from 'vitest'
import { parseMessage } from '../../src/chat/nlu'
import { gazetteerFixture, players, teams } from '../fixtures'

describe('parseMessage', () => {
  it('recognizes help', () => {
    expect(parseMessage('help', gazetteerFixture)).toEqual({ intent: 'help' })
    expect(parseMessage('what can you do?', gazetteerFixture)).toEqual({ intent: 'help' })
  })

  it('recognizes show_teams', () => {
    expect(parseMessage('show the standings', gazetteerFixture)).toEqual({ intent: 'show_teams' })
  })

  it('recognizes show_team with a resolved team', () => {
    expect(parseMessage('Boston roster', gazetteerFixture)).toEqual({
      intent: 'show_team',
      team: { status: 'found', entity: teams.celtics },
    })
  })

  it('recognizes show_player with a resolved player', () => {
    expect(parseMessage('who is Jordan Poole', gazetteerFixture)).toEqual({
      intent: 'show_player',
      player: { status: 'found', entity: players.jordanPoole },
    })
  })

  it('recognizes free-agent listing', () => {
    expect(parseMessage('show free agents', gazetteerFixture)).toEqual({
      intent: 'show_players',
      freeAgentsOnly: true,
    })
  })

  it('recognizes show_salary_cap', () => {
    expect(parseMessage('salary cap info', gazetteerFixture)).toEqual({
      intent: 'show_salary_cap',
    })
  })

  it('recognizes show_contract_options', () => {
    expect(parseMessage('contract options for Malik Beasley', gazetteerFixture)).toEqual({
      intent: 'show_contract_options',
      player: { status: 'found', entity: players.freeAgent },
    })
  })

  it('recognizes sign_player with a tier keyword', () => {
    expect(parseMessage('sign Malik Beasley to the minimum', gazetteerFixture)).toEqual({
      intent: 'sign_player',
      player: { status: 'found', entity: players.freeAgent },
      tier: 'minimum',
    })
  })

  it('recognizes start_trade with both teams', () => {
    expect(parseMessage('start a trade between the Celtics and the Lakers', gazetteerFixture)).toEqual({
      intent: 'start_trade',
      teams: [teams.celtics, teams.lakers],
    })
  })

  it('recognizes add_asset within a trade context', () => {
    expect(parseMessage('add Jordan Poole to the trade', gazetteerFixture)).toEqual({
      intent: 'add_asset',
      player: { status: 'found', entity: players.jordanPoole },
      pick: null,
    })
  })

  it('recognizes remove_asset', () => {
    expect(parseMessage('remove Jordan Poole from the trade', gazetteerFixture)).toEqual({
      intent: 'remove_asset',
      player: { status: 'found', entity: players.jordanPoole },
      pick: null,
    })
  })

  it('recognizes commit_trade', () => {
    expect(parseMessage('commit the trade', gazetteerFixture)).toEqual({ intent: 'commit_trade' })
    expect(parseMessage('execute this trade', gazetteerFixture)).toEqual({ intent: 'commit_trade' })
  })

  it('recognizes validate_trade', () => {
    expect(parseMessage('is this trade legal?', gazetteerFixture)).toEqual({
      intent: 'validate_trade',
    })
  })

  it('recognizes show_trade', () => {
    expect(parseMessage('show the trade', gazetteerFixture)).toEqual({ intent: 'show_trade' })
  })

  it('recognizes clear_trade', () => {
    expect(parseMessage('clear the trade', gazetteerFixture)).toEqual({ intent: 'clear_trade' })
  })

  it('falls back to unknown instead of guessing', () => {
    expect(parseMessage('what is the meaning of basketball', gazetteerFixture)).toEqual({
      intent: 'unknown',
    })
  })

  it('does not read a player named Max as a max-contract request', () => {
    // detectTier must ignore the player's own name tokens.
    const gaz = {
      ...gazetteerFixture,
      players: [...gazetteerFixture.players, { ...players.freeAgent, id: 99, name: 'Max Strus' }],
    }
    const parsed = parseMessage('sign Max Strus', gaz)
    expect(parsed).toMatchObject({ intent: 'sign_player', tier: null })
  })
})
