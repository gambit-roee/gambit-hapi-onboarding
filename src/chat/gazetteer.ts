// Entity resolution against a gazetteer built from the live /players and /teams data.
// Exact matches resolve; multiple matches are returned as candidates; near-misses
// (Levenshtein) only ever produce SUGGESTIONS for a clarification question — the bot
// never auto-picks a fuzzy match (plan/notes.md Architecture #2, decision #8).

import type { Player, Team } from '../types/domain'

export type Resolution<T> =
  | { status: 'found'; entity: T }
  | { status: 'ambiguous'; candidates: T[] }
  | { status: 'none'; suggestions: T[] }

export interface Gazetteer {
  players: Player[]
  teams: Team[]
}

export function buildGazetteer(players: Player[], teams: Team[]): Gazetteer {
  return { players, teams }
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip accents (e.g. Jokić → jokic)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokens(text: string): string[] {
  const n = normalize(text)
  return n ? n.split(' ') : []
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const curr = [i]
    for (let j = 1; j <= n; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    prev = curr
  }
  return prev[n]
}

function dedupe<T extends { id: number }>(items: T[]): T[] {
  const seen = new Set<number>()
  return items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)))
}

function toResolution<T extends { id: number }>(matches: T[], suggestions: T[]): Resolution<T> {
  const unique = dedupe(matches)
  if (unique.length === 1) return { status: 'found', entity: unique[0] }
  if (unique.length > 1) return { status: 'ambiguous', candidates: unique.slice(0, 5) }
  return { status: 'none', suggestions: dedupe(suggestions).slice(0, 3) }
}

// Substring containment on token boundaries: "sign jaylen brown please" contains "jaylen brown".
function containsPhrase(messageTokens: string[], phrase: string): boolean {
  const phraseTokens = phrase.split(' ')
  outer: for (let i = 0; i + phraseTokens.length <= messageTokens.length; i++) {
    for (let j = 0; j < phraseTokens.length; j++) {
      if (messageTokens[i + j] !== phraseTokens[j]) continue outer
    }
    return true
  }
  return false
}

export function resolvePlayer(gazetteer: Gazetteer, text: string): Resolution<Player> {
  const msgTokens = tokens(text)
  if (msgTokens.length === 0) return { status: 'none', suggestions: [] }

  // 1. Full-name phrase match
  const fullMatches = gazetteer.players.filter((p) => containsPhrase(msgTokens, normalize(p.name)))
  if (fullMatches.length > 0) return toResolution(fullMatches, [])

  // 2. Single-token match against first or last name
  const tokenMatches = gazetteer.players.filter((p) => {
    const nameTokens = normalize(p.name).split(' ')
    return nameTokens.some((nt) => msgTokens.includes(nt))
  })
  if (tokenMatches.length > 0) return toResolution(tokenMatches, [])

  // 3. Fuzzy — suggestions only, never auto-picked
  const suggestions = gazetteer.players.filter((p) => {
    const nameTokens = normalize(p.name).split(' ')
    return nameTokens.some((nt) => msgTokens.some((mt) => mt.length > 3 && levenshtein(mt, nt) <= 2))
  })
  return { status: 'none', suggestions }
}

export function resolveTeam(gazetteer: Gazetteer, text: string): Resolution<Team> {
  const msgTokens = tokens(text)
  if (msgTokens.length === 0) return { status: 'none', suggestions: [] }

  const matches = gazetteer.teams.filter((t) => {
    return (
      containsPhrase(msgTokens, normalize(t.name)) ||
      containsPhrase(msgTokens, normalize(t.city)) ||
      msgTokens.includes(t.abbreviation.toLowerCase())
    )
  })
  if (matches.length > 0) return toResolution(matches, [])

  const suggestions = gazetteer.teams.filter((t) =>
    msgTokens.some(
      (mt) =>
        mt.length > 3 &&
        (levenshtein(mt, normalize(t.name)) <= 2 || levenshtein(mt, normalize(t.city)) <= 2),
    ),
  )
  return { status: 'none', suggestions }
}

// Resolve several distinct teams from one message (e.g. "trade between Celtics and Lakers").
export function resolveTeams(gazetteer: Gazetteer, text: string): Team[] {
  const msgTokens = tokens(text)
  return gazetteer.teams.filter(
    (t) =>
      containsPhrase(msgTokens, normalize(t.name)) ||
      containsPhrase(msgTokens, normalize(t.city)) ||
      msgTokens.includes(t.abbreviation.toLowerCase()),
  )
}
