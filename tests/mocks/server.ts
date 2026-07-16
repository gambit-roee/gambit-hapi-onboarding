// MSW mock of the bball-gm.com API so the default suite is deterministic and
// never touches the live network (plan/TESTS.md, suggested stack).

import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { API_BASE } from '../../src/services/bballGmClient'
import { allPlayers, allTeams, salaryCapFixture, validationResultFixture } from '../fixtures'

export const handlers = [
  http.get(`${API_BASE}/teams`, () => HttpResponse.json(allTeams)),
  http.get(`${API_BASE}/players`, () => HttpResponse.json(allPlayers)),
  http.get(`${API_BASE}/players/:id`, ({ params }) => {
    const player = allPlayers.find((p) => p.id === Number(params.id))
    return player
      ? HttpResponse.json(player)
      : HttpResponse.json({ error: 'Player not found' }, { status: 404 })
  }),
  http.get(`${API_BASE}/salary-cap`, () => HttpResponse.json(salaryCapFixture)),
  http.get(`${API_BASE}/draft-picks`, () => HttpResponse.json([])),
  http.post(`${API_BASE}/trades/validate`, () => HttpResponse.json(validationResultFixture)),
]

export const server = setupServer(...handlers)
