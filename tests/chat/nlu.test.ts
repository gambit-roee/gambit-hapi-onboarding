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

  describe('propose_trade (full-trade sentences)', () => {
    it('parses "TEAM trade X to TEAM for Y" with both teams named', () => {
      expect(
        parseMessage('Lakers trade Jordan Poole to Boston for Jaylen Brown', gazetteerFixture),
      ).toEqual({
        intent: 'propose_trade',
        teamA: { status: 'found', entity: teams.lakers },
        teamB: { status: 'found', entity: teams.celtics },
        outAssets: [
          { raw: 'jordan poole', kind: 'player', player: { status: 'found', entity: players.jordanPoole } },
        ],
        inAssets: [
          { raw: 'jaylen brown', kind: 'player', player: { status: 'found', entity: players.jaylenBrown } },
        ],
      })
    })

    it('parses "send X to TEAM for Y and a pick" without a sending team (inferred later)', () => {
      const parsed = parseMessage(
        'send Jordan Poole to the Celtics for Jaylen Brown and a 2027 first round pick',
        gazetteerFixture,
      )
      expect(parsed).toMatchObject({
        intent: 'propose_trade',
        teamA: null,
        teamB: { status: 'found', entity: teams.celtics },
        outAssets: [{ kind: 'player' }],
        inAssets: [
          { kind: 'player', player: { status: 'found', entity: players.jaylenBrown } },
          { kind: 'pick', pick: { year: 2027, round: 1 } },
        ],
      })
    })

    it('parses "trade X for Y" with both teams inferred', () => {
      expect(parseMessage('trade Jordan Poole for Jaylen Brown', gazetteerFixture)).toMatchObject({
        intent: 'propose_trade',
        teamA: null,
        teamB: null,
        outAssets: [{ kind: 'player', player: { status: 'found', entity: players.jordanPoole } }],
        inAssets: [{ kind: 'player', player: { status: 'found', entity: players.jaylenBrown } }],
      })
    })

    it('splits comma-separated asset lists', () => {
      const parsed = parseMessage(
        'trade Jordan Poole, Chris Paul for Jaylen Brown',
        gazetteerFixture,
      )
      expect(parsed).toMatchObject({
        intent: 'propose_trade',
        outAssets: [
          { kind: 'player', player: { status: 'found', entity: players.jordanPoole } },
          { kind: 'player', player: { status: 'found', entity: players.chrisPaul } },
        ],
      })
    })

    it('accepts third-person verbs that skip the trade block ("Lakers trades …")', () => {
      expect(
        parseMessage('Lakers trades Jordan Poole for Jaylen Brown', gazetteerFixture),
      ).toMatchObject({
        intent: 'propose_trade',
        teamA: { status: 'found', entity: teams.lakers },
      })
    })

    it('reads "a 2027 first" as a pick even without the word "pick"', () => {
      expect(parseMessage('trade a 2027 first for Jordan Poole', gazetteerFixture)).toMatchObject({
        intent: 'propose_trade',
        outAssets: [{ kind: 'pick', pick: { year: 2027, round: 1 } }],
      })
    })

    it('keeps unresolved names as clarifiable resolutions, not guesses', () => {
      const parsed = parseMessage('trade Jordn Pool for Jaylen Brown', gazetteerFixture)
      expect(parsed).toMatchObject({ intent: 'propose_trade' })
      if (parsed.intent === 'propose_trade') {
        expect(parsed.outAssets[0]).toMatchObject({
          kind: 'player',
          player: { status: 'none' },
        })
      }
    })

    it('does not swallow the incremental intents (non-regression)', () => {
      expect(
        parseMessage('start a trade between the Celtics and the Lakers', gazetteerFixture),
      ).toMatchObject({ intent: 'start_trade' })
      expect(parseMessage('add Jordan Poole to the trade', gazetteerFixture)).toMatchObject({
        intent: 'add_asset',
      })
      expect(parseMessage('is this trade legal?', gazetteerFixture)).toEqual({
        intent: 'validate_trade',
      })
      expect(parseMessage('trade for a center', gazetteerFixture)).toEqual({
        intent: 'show_trade',
      })
      // "send X for depth" has no resolvable asset on the right side — stays add_asset
      expect(parseMessage('send Jordan Poole for depth', gazetteerFixture)).toMatchObject({
        intent: 'add_asset',
      })
    })

    it('relaxed detectPick still benefits add_asset', () => {
      expect(parseMessage('add the 2027 first to the trade', gazetteerFixture)).toMatchObject({
        intent: 'add_asset',
        pick: { year: 2027, round: 1 },
      })
      // but a bare round word never reads as a pick
      expect(parseMessage('add Jordan Poole to the trade', gazetteerFixture)).toMatchObject({
        intent: 'add_asset',
        pick: null,
      })
    })
  })

  describe('open_trade (bare "trade")', () => {
    it('recognizes the bare forms', () => {
      expect(parseMessage('trade', gazetteerFixture)).toEqual({ intent: 'open_trade' })
      expect(parseMessage('trade machine', gazetteerFixture)).toEqual({ intent: 'open_trade' })
      expect(parseMessage('open the trade', gazetteerFixture)).toEqual({ intent: 'open_trade' })
      expect(parseMessage('new trade', gazetteerFixture)).toEqual({ intent: 'open_trade' })
    })

    it('does not steal the existing trade intents', () => {
      expect(parseMessage('show the trade', gazetteerFixture)).toEqual({ intent: 'show_trade' })
      expect(parseMessage('clear the trade', gazetteerFixture)).toEqual({ intent: 'clear_trade' })
      expect(
        parseMessage('start a trade between the Celtics and the Lakers', gazetteerFixture),
      ).toMatchObject({ intent: 'start_trade' })
      expect(
        parseMessage('trade Jordan Poole for Jaylen Brown', gazetteerFixture),
      ).toMatchObject({ intent: 'propose_trade' })
    })
  })

  describe('entity_mention (bare names)', () => {
    it('reads a bare player name', () => {
      expect(parseMessage('Jordan Poole', gazetteerFixture)).toEqual({
        intent: 'entity_mention',
        phrases: [
          { raw: 'jordan poole', kind: 'player', player: { status: 'found', entity: players.jordanPoole } },
        ],
      })
      expect(parseMessage('poole', gazetteerFixture)).toMatchObject({
        intent: 'entity_mention',
        phrases: [{ kind: 'player', player: { status: 'found' } }],
      })
    })

    it('reads a bare team name', () => {
      expect(parseMessage('boston', gazetteerFixture)).toMatchObject({
        intent: 'entity_mention',
        phrases: [{ kind: 'team', team: { status: 'found', entity: teams.celtics } }],
      })
    })

    it('reads a name list, including a pick phrase', () => {
      const parsed = parseMessage('poole, brown and the celtics 2027 first round pick', gazetteerFixture)
      expect(parsed).toMatchObject({
        intent: 'entity_mention',
        phrases: [
          { kind: 'player', player: { status: 'found', entity: players.jordanPoole } },
          { kind: 'player', player: { status: 'found', entity: players.jaylenBrown } },
          { kind: 'pick', pick: { year: 2027, round: 1 } },
        ],
      })
    })

    it('keeps prose and long garbage as unknown', () => {
      expect(parseMessage('what is the meaning of basketball', gazetteerFixture)).toEqual({
        intent: 'unknown',
      })
      expect(parseMessage('bake me a cake', gazetteerFixture)).toEqual({ intent: 'unknown' })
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
