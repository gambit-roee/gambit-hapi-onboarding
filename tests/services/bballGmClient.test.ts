// Phase A basic tests (plan/TESTS.md): a successful API call returns correctly parsed
// data, and failures are normalized into ApiError { code, message, details }.

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { API_BASE, ApiError, bballGmClient } from '../../src/services/bballGmClient'
import { server } from '../mocks/server'
import { allTeams, players, validationResultFixture } from '../fixtures'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('bballGmClient', () => {
  it('returns parsed teams from GET /teams', async () => {
    await expect(bballGmClient.getTeams()).resolves.toEqual(allTeams)
  })

  it('returns a parsed player from GET /players/:id', async () => {
    await expect(bballGmClient.getPlayer(players.jaylenBrown.id)).resolves.toEqual(
      players.jaylenBrown,
    )
  })

  it('POSTs a trade and returns the parsed validation result', async () => {
    const result = await bballGmClient.validateTrade({
      teams: [
        { teamId: 2, sendingPlayerIds: [], receivingPlayerIds: [17329], sendingPickIds: [], receivingPickIds: [] },
        { teamId: 14, sendingPlayerIds: [17329], receivingPlayerIds: [], sendingPickIds: [], receivingPickIds: [] },
      ],
    })
    expect(result).toEqual(validationResultFixture)
  })

  it('normalizes a 400 with a JSON-stringified Zod issue array into validation_error', async () => {
    const issues = [{ path: ['teams'], message: 'Required' }]
    server.use(
      http.post(`${API_BASE}/trades/validate`, () =>
        HttpResponse.json({ error: JSON.stringify(issues) }, { status: 400 }),
      ),
    )
    const err = await bballGmClient.validateTrade({ teams: [] }).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.code).toBe('validation_error')
    expect(err.details).toEqual(issues)
  })

  it('normalizes unexpected HTTP failures with an http_<status> code', async () => {
    server.use(http.get(`${API_BASE}/teams`, () => HttpResponse.json({}, { status: 500 })))
    const err = await bballGmClient.getTeams().catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.code).toBe('http_500')
  })
})
