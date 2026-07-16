// Opt-in LIVE end-to-end session (never in the default suite — see vitest.live.config.ts):
// drives a full chat session through controller → action layer → real bball-gm.com API →
// reducer → narrator, asserting readable output and correct state at every step.

import { describe, expect, it } from 'vitest'
import { confirmPendingCommit, loadInitialData } from '../../src/actions/actionLayer'
import { handleUserMessage } from '../../src/chat/controller'
import { COMMITTED_TRADES_KEY } from '../../src/services/siteBridge'
import { appReducer } from '../../src/state/appReducer'
import { initialState, type AppEvent, type AppState } from '../../src/state/types'

describe('live end-to-end chat session', () => {
  it('loads data, shows a roster, builds and validates a trade', async () => {
    let state: AppState = initialState
    const dispatch = (e: AppEvent) => {
      state = appReducer(state, e)
    }

    await loadInitialData(dispatch)
    expect(state.loading).toBe(false)
    expect(state.loadError).toBeNull()
    expect(state.teams.length).toBeGreaterThanOrEqual(30)
    expect(state.players.length).toBeGreaterThan(400)

    const send = (text: string) => handleUserMessage(text, state, dispatch)

    await send('Boston roster')
    const rosterMsg = state.messages.at(-1)!
    expect(rosterMsg.kind).toBe('bot')
    expect(rosterMsg.text).toContain('Boston Celtics')
    expect(rosterMsg.text).not.toContain('{')

    await send('start a trade between the Celtics and the Lakers')
    expect(state.tradeDraft).not.toBeNull()

    // Add one real player from each side, by their live roster names.
    const bos = state.teams.find((t) => t.abbreviation === 'BOS')!
    const lal = state.teams.find((t) => t.abbreviation === 'LAL')!
    const bosPlayer = state.players.find((p) => p.teamId === bos.id && p.signingStatus === 'active')!
    const lalPlayer = state.players.find((p) => p.teamId === lal.id && p.signingStatus === 'active')!
    await send(`add ${bosPlayer.name} to the trade`)
    await send(`add ${lalPlayer.name} to the trade`)
    expect(state.tradeDraft!.sides.flatMap((s) => s.playersOut)).toEqual(
      expect.arrayContaining([bosPlayer.id, lalPlayer.id]),
    )

    await send('validate the trade')
    expect(state.tradeDraft!.lastValidation).not.toBeNull()
    const narration = state.messages.at(-1)!
    expect(narration.kind).toBe('event')
    expect(narration.text).toMatch(/This trade is (legal|NOT legal)\./)
    expect(narration.text).not.toContain('{')

    // If the CBA engine approved this trade, walk the commit flow end-to-end: the
    // confirmation card, then the write into the site's own localStorage schema.
    if (state.tradeDraft!.lastValidation!.isValid) {
      await send('commit the trade')
      expect(state.pendingAction).toMatchObject({ kind: 'commit_trade' })
      const pending = state.pendingAction
      if (pending?.kind === 'commit_trade') {
        // jsdom has no site iframe, so this exercises the localStorage fallback path.
        await confirmPendingCommit(
          dispatch,
          pending,
          state.tradeDraft,
          state.basePlayers,
          state.draftPicks,
          state.teams,
          'ui',
        )
      }
      expect(state.tradeDraft).toBeNull()
      const committed = JSON.parse(localStorage.getItem(COMMITTED_TRADES_KEY)!)
      expect(committed.playerTeam[String(bosPlayer.id)]).toBe(lal.id)
      expect(committed.playerTeam[String(lalPlayer.id)]).toBe(bos.id)
      // The chat's league view now agrees with what the site will render.
      const movedPlayer = state.players.find((p) => p.id === bosPlayer.id)!
      expect(movedPlayer.teamId).toBe(lal.id)
    }

    console.log('--- live session feed ---\n' + state.messages.map((m) => `[${m.kind}] ${m.text}`).join('\n'))
  })
})
