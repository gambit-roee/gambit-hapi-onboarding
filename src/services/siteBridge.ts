// Bridge to the REAL bball-gm.com site's client-side state. The site (served same-origin
// through our proxy — see vite.config.ts / vercel.json) persists its user-visible mutations
// in localStorage under the versioned keys below; schemas were reverse-engineered from its
// bundle (2026-07-16) and are validated before every write — on any mismatch we fail loud
// and never overwrite the site's data.
//
// The site reads these keys only at boot, so after a write the iframe must be reloaded
// (registerSiteReloader / reloadSiteFrame). If the site team ever ships a `storage`-event
// listener or postMessage API, the reload can be dropped with no other changes here.

import type { Player, Team, TradeDraft } from '../types/domain'
import { ApiError } from './bballGmClient'

export const COMMITTED_TRADES_KEY = 'nba-trade-machine:committed-trades:v1'
export const SIGNED_FAS_KEY = 'nba-trade-machine:signed-fas:v2'
export const SALARY_OVERRIDES_KEY = 'nba-trade-machine:salary-overrides:v1'

// { playerTeam: { [playerId]: newTeamId }, pickTeam: { [pickId]: newTeamId } }
export interface CommittedTrades {
  playerTeam: Record<string, number>
  pickTeam: Record<string, number>
}

export interface SignedFA {
  playerId: number
  playerName: string
  originalTeamId: number
  signingTeamId: number
  salary: number
  contractYears: number
  contractType: string
}

export interface SalaryOverride {
  playerId: number
  playerName: string
  salary: number
  yearsRemaining: number
  isStretchAndWaive: boolean
}

export interface SiteState {
  committedTrades: CommittedTrades
  signedFAs: SignedFA[]
  salaryOverrides: Record<string, SalaryOverride>
}

const EMPTY_STATE: SiteState = {
  committedTrades: { playerTeam: {}, pickTeam: {} },
  signedFAs: [],
  salaryOverrides: {},
}

function isNumberRecord(v: unknown): v is Record<string, number> {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.values(v).every((n) => typeof n === 'number')
  )
}

function isCommittedTrades(v: unknown): v is CommittedTrades {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return isNumberRecord(o.playerTeam) && isNumberRecord(o.pickTeam)
}

function isSignedFA(v: unknown): v is SignedFA {
  if (typeof v !== 'object' || v === null) return false
  const o = v as Record<string, unknown>
  return (
    typeof o.playerId === 'number' &&
    typeof o.playerName === 'string' &&
    typeof o.originalTeamId === 'number' &&
    typeof o.signingTeamId === 'number' &&
    typeof o.salary === 'number'
  )
}

function isSignedFAList(v: unknown): v is SignedFA[] {
  return Array.isArray(v) && v.every(isSignedFA)
}

function isOverrides(v: unknown): v is Record<string, SalaryOverride> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  return Object.values(v).every(
    (o) =>
      typeof o === 'object' &&
      o !== null &&
      typeof (o as SalaryOverride).playerId === 'number' &&
      typeof (o as SalaryOverride).salary === 'number',
  )
}

function schemaError(key: string, value: unknown): ApiError {
  return new ApiError({
    code: 'site_schema_mismatch',
    message: `The site's stored data under "${key}" doesn't match the format this chat knows. The site may have updated — nothing was changed.`,
    details: typeof value === 'string' ? value.slice(0, 500) : value,
  })
}

function readKey<T>(key: string, validate: (v: unknown) => v is T, empty: T): T {
  const raw = localStorage.getItem(key)
  if (raw === null) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw schemaError(key, raw)
  }
  if (!validate(parsed)) throw schemaError(key, parsed)
  return parsed
}

export function readSiteState(): SiteState {
  return {
    committedTrades: readKey(COMMITTED_TRADES_KEY, isCommittedTrades, EMPTY_STATE.committedTrades),
    signedFAs: readKey(SIGNED_FAS_KEY, isSignedFAList, EMPTY_STATE.signedFAs),
    salaryOverrides: readKey(SALARY_OVERRIDES_KEY, isOverrides, EMPTY_STATE.salaryOverrides),
  }
}

// --- Writes (validate-first; update the poller's baseline so we don't narrate ourselves) ---

function writeKey(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value))
  acknowledgeExternalWrite()
}

// Commit a validated trade draft into the site's committed-trades mapping: every outgoing
// player/pick is assigned to the OTHER side's team, exactly like the site's own commit.
export function applyTradeToSite(draft: TradeDraft): void {
  const current = readKey(COMMITTED_TRADES_KEY, isCommittedTrades, EMPTY_STATE.committedTrades)
  const [a, b] = draft.sides
  const playerTeam = { ...current.playerTeam }
  const pickTeam = { ...current.pickTeam }
  for (const id of a.playersOut) playerTeam[String(id)] = b.teamId
  for (const id of b.playersOut) playerTeam[String(id)] = a.teamId
  for (const id of a.picksOut) pickTeam[String(id)] = b.teamId
  for (const id of b.picksOut) pickTeam[String(id)] = a.teamId
  writeKey(COMMITTED_TRADES_KEY, { playerTeam, pickTeam })
}

export function recordSigningOnSite(record: SignedFA): void {
  const current = readKey(SIGNED_FAS_KEY, isSignedFAList, EMPTY_STATE.signedFAs)
  if (current.some((s) => s.playerId === record.playerId)) return
  writeKey(SIGNED_FAS_KEY, [...current, record])
}

// --- Effective league view: base API data with the site's local mutations applied, so the
// chat's rosters/free-agent answers always agree with what the real site displays. ---

export function applySiteStateToPlayers(
  basePlayers: Player[],
  teams: Team[],
  site: SiteState,
): Player[] {
  const teamById = new Map(teams.map((t) => [t.id, t]))
  const signedById = new Map(site.signedFAs.map((s) => [s.playerId, s]))
  return basePlayers.map((p) => {
    let player = p
    const signed = signedById.get(p.id)
    if (signed && p.signingStatus === 'free-agent') {
      const team = teamById.get(signed.signingTeamId)
      player = {
        ...player,
        signingStatus: 'active',
        teamId: signed.signingTeamId,
        teamName: team?.name ?? player.teamName,
        teamAbbreviation: team?.abbreviation ?? player.teamAbbreviation,
        salary: signed.salary,
        contractYears: signed.contractYears ?? player.contractYears,
        yearsRemaining: signed.contractYears ?? player.yearsRemaining,
      }
    }
    const tradedTo = site.committedTrades.playerTeam[String(p.id)]
    if (tradedTo !== undefined) {
      const team = teamById.get(tradedTo)
      player = {
        ...player,
        teamId: tradedTo,
        teamName: team?.name ?? player.teamName,
        teamAbbreviation: team?.abbreviation ?? player.teamAbbreviation,
      }
    }
    return player
  })
}

// --- Change detection (site → chat narration) ---

export interface SiteChange {
  kind: 'trade_committed' | 'player_signed' | 'signing_undone' | 'player_waived' | 'site_reset'
  description: string
}

export function diffSiteState(
  prev: SiteState,
  next: SiteState,
  teamLabel: (id: number) => string,
  playerLabel: (id: number) => string,
): SiteChange[] {
  const changes: SiteChange[] = []

  const movedPlayers = Object.entries(next.committedTrades.playerTeam).filter(
    ([id, teamId]) => prev.committedTrades.playerTeam[id] !== teamId,
  )
  const movedPicks = Object.entries(next.committedTrades.pickTeam).filter(
    ([id, teamId]) => prev.committedTrades.pickTeam[id] !== teamId,
  )
  if (movedPlayers.length > 0 || movedPicks.length > 0) {
    const parts = [
      ...movedPlayers.map(([id, teamId]) => `${playerLabel(Number(id))} → ${teamLabel(teamId)}`),
      ...movedPicks.map(([id, teamId]) => `pick #${id} → ${teamLabel(teamId)}`),
    ]
    changes.push({ kind: 'trade_committed', description: `a trade was committed: ${parts.join(', ')}` })
  }

  const prevSigned = new Set(prev.signedFAs.map((s) => s.playerId))
  const nextSigned = new Map(next.signedFAs.map((s) => [s.playerId, s]))
  for (const s of next.signedFAs) {
    if (!prevSigned.has(s.playerId)) {
      changes.push({
        kind: 'player_signed',
        description: `${s.playerName} was signed by ${teamLabel(s.signingTeamId)}`,
      })
    }
  }
  for (const s of prev.signedFAs) {
    if (!nextSigned.has(s.playerId)) {
      changes.push({ kind: 'signing_undone', description: `the signing of ${s.playerName} was undone` })
    }
  }

  for (const [id, o] of Object.entries(next.salaryOverrides)) {
    if (!prev.salaryOverrides[id]) {
      changes.push({
        kind: 'player_waived',
        description: `${o.playerName} was ${o.isStretchAndWaive ? 'stretched and waived' : 'waived'}`,
      })
    }
  }

  const emptied =
    Object.keys(next.committedTrades.playerTeam).length === 0 &&
    next.signedFAs.length === 0 &&
    Object.keys(next.salaryOverrides).length === 0
  const prevItemCount =
    Object.keys(prev.committedTrades.playerTeam).length +
    prev.signedFAs.length +
    Object.keys(prev.salaryOverrides).length
  // A wipe of several items at once reads as a league reset; a single undo keeps its
  // specific narration above.
  if (emptied && prevItemCount >= 2 && changes.every((c) => c.kind !== 'trade_committed')) {
    return [{ kind: 'site_reset', description: 'the league was reset to its original state' }]
  }

  return changes
}

// Raw-string snapshot used by the poller; writes above update it so our own changes
// are never narrated back as site activity.
const WATCHED_KEYS = [COMMITTED_TRADES_KEY, SIGNED_FAS_KEY, SALARY_OVERRIDES_KEY]
const lastSeen: Record<string, string | null> = {}

function snapshotChanged(): boolean {
  return WATCHED_KEYS.some((k) => localStorage.getItem(k) !== (lastSeen[k] ?? null))
}

function takeSnapshot(): void {
  for (const k of WATCHED_KEYS) lastSeen[k] = localStorage.getItem(k)
}

// Each active subscription registers a baseline refresher so a write WE initiated also
// resets its diff baseline (`prev`) — not just the raw snapshot. Without this, the next
// genuine site change would re-narrate our own earlier write alongside it.
const baselineRefreshers = new Set<() => void>()

// Call after any site-state write this app caused outside writeKey — e.g. the siteDriver
// clicking the site's own "Keep Trade" button, which makes the SITE write localStorage.
// The poller then treats the current stored state as already-seen and stays quiet.
export function acknowledgeExternalWrite(): void {
  takeSnapshot()
  for (const refresh of baselineRefreshers) refresh()
}

// Polls localStorage and reports changes made by the user in the real site's UI.
// Returns an unsubscribe function. On a schema mismatch, reports once and stops.
export function subscribeSiteChanges(
  onChanges: (changes: SiteChange[]) => void,
  labels: { teamLabel: (id: number) => string; playerLabel: (id: number) => string },
  intervalMs = 1500,
): () => void {
  let prev: SiteState
  try {
    prev = readSiteState()
  } catch {
    prev = EMPTY_STATE
  }
  takeSnapshot()

  const refreshBaseline = () => {
    try {
      prev = readSiteState()
    } catch {
      // unreadable state: keep the old baseline — the poll tick will report the mismatch
    }
  }
  baselineRefreshers.add(refreshBaseline)

  const timer = setInterval(() => {
    if (!snapshotChanged()) return
    try {
      const next = readSiteState()
      const changes = diffSiteState(prev, next, labels.teamLabel, labels.playerLabel)
      prev = next
      takeSnapshot()
      if (changes.length > 0) onChanges(changes)
    } catch {
      clearInterval(timer)
      baselineRefreshers.delete(refreshBaseline)
      onChanges([
        {
          kind: 'site_reset',
          description:
            "the site's stored data changed to a format this chat doesn't recognize — site activity narration is paused",
        },
      ])
    }
  }, intervalMs)
  return () => {
    clearInterval(timer)
    baselineRefreshers.delete(refreshBaseline)
  }
}

// --- Iframe reload registry: SiteFrame registers, the action layer triggers. ---

let reloader: (() => void) | null = null

export function registerSiteReloader(fn: (() => void) | null): void {
  reloader = fn
}

export function reloadSiteFrame(): void {
  reloader?.()
}
