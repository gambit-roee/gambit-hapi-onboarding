// Thin wrapper around the bball-gm.com API — the only module that talks to the network.
// Every failure is normalized into ApiError { code, message, details } so upper layers
// (narrator, action layer) never deal with raw fetch/HTTP shapes.

import type {
  ContractOptions,
  DraftPick,
  Player,
  SalaryCapInfo,
  SignRequest,
  Team,
  TeamCapSheet,
  TeamWithRoster,
  TradeValidationRequest,
  TradeValidationResult,
} from '../types/domain'

export const API_BASE = 'https://bball-gm.com/api'

export interface NormalizedError {
  code: string
  message: string
  details: unknown
}

export class ApiError extends Error {
  code: string
  details: unknown

  constructor({ code, message, details }: NormalizedError) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.details = details
  }
}

// POST endpoints return HTTP 400 with { error: "<JSON-stringified Zod issue array>" }
// for malformed payloads (verified in the Phase 0 spike). Parse the inner string when possible.
function normalizeHttpError(status: number, body: unknown): NormalizedError {
  if (body && typeof body === 'object' && 'error' in body) {
    const raw = (body as { error: unknown }).error
    if (typeof raw === 'string') {
      try {
        const issues = JSON.parse(raw)
        return {
          code: 'validation_error',
          message: 'The API rejected the request payload.',
          details: issues,
        }
      } catch {
        return { code: `http_${status}`, message: raw, details: body }
      }
    }
  }
  return {
    code: `http_${status}`,
    message: `The API returned an unexpected error (HTTP ${status}).`,
    details: body,
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, init)
  } catch (cause) {
    throw new ApiError({
      code: 'network_error',
      message: 'Could not reach bball-gm.com — check your connection.',
      details: cause instanceof Error ? cause.message : cause,
    })
  }

  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // Non-JSON body; leave as null. Errors below still carry the status code.
  }

  if (!response.ok) {
    throw new ApiError(normalizeHttpError(response.status, body))
  }
  return body as T
}

function post<T>(path: string, payload: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

export const bballGmClient = {
  getTeams: () => request<Team[]>('/teams'),
  getTeam: (id: number) => request<TeamWithRoster>(`/teams/${id}`),
  getPlayers: () => request<Player[]>('/players'),
  getPlayer: (id: number) => request<Player>(`/players/${id}`),
  getContractOptions: (playerId: number) =>
    request<ContractOptions>(`/players/${playerId}/contract-options`),
  signPlayer: (playerId: number, body: SignRequest) =>
    post<Player>(`/players/${playerId}/sign`, body),
  getDraftPicks: () => request<DraftPick[]>('/draft-picks'),
  getSalaryCap: () => request<SalaryCapInfo>('/salary-cap'),
  getSalaryCapTeams: () => request<TeamCapSheet[]>('/salary-cap/teams'),
  validateTrade: (body: TradeValidationRequest) =>
    post<TradeValidationResult>('/trades/validate', body),
}

export type BballGmClient = typeof bballGmClient
