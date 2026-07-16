// Drives the REAL site's trade builder inside the same-origin iframe with plain synthetic
// clicks — verified viable by the Phase 0 spike (plan/notes.md "Phase 0 spike" section).
//
// Contract: the chat's TradeDraft is the single source of truth; the builder is a projection.
// Every sync is an idempotent full replay — reset to a clean builder (an in-place reload,
// since the site keeps no draft state) and rebuild from the plan. Any anchor that fails to
// appear throws a DriverError naming the step (fail-loud, never half-apply silently); chat
// state is never touched from here.

import type { DraftPick, Player, Team, TradeDraft } from '../types/domain'

export class DriverError extends Error {
  readonly step: string
  constructor(step: string, detail?: string) {
    super(`site builder automation failed at "${step}"${detail ? ` — ${detail}` : ''}`)
    this.name = 'DriverError'
    this.step = step
  }
}

interface PlanTeam {
  id: number
  abbreviation: string
  name: string
}

export interface PlanAsset {
  teamIdx: 0 | 1
  kind: 'player' | 'pick'
  // Visible row text that identifies the asset: the player's exact name, or the pick row's
  // "<year> Rd<round> — <Own|origin nickname>" prefix.
  matchText: string
}

export interface BuilderPlan {
  teams: [PlanTeam, PlanTeam]
  assets: PlanAsset[]
}

// Pure: TradeDraft -> the click plan. Throws DriverError('plan') on unknown ids so a stale
// draft can never turn into arbitrary clicks.
export function draftToPlan(
  draft: TradeDraft,
  ctx: { players: Player[]; draftPicks: DraftPick[]; teams: Team[] },
): BuilderPlan {
  const teams = draft.sides.map((side) => {
    const t = ctx.teams.find((t) => t.id === side.teamId)
    if (!t) throw new DriverError('plan', `unknown team #${side.teamId}`)
    return { id: t.id, abbreviation: t.abbreviation, name: t.name }
  }) as [PlanTeam, PlanTeam]
  const assets: PlanAsset[] = []
  draft.sides.forEach((side, i) => {
    const teamIdx = i as 0 | 1
    for (const id of side.playersOut) {
      const p = ctx.players.find((p) => p.id === id)
      if (!p) throw new DriverError('plan', `unknown player #${id}`)
      assets.push({ teamIdx, kind: 'player', matchText: p.name })
    }
    for (const id of side.picksOut) {
      const pick = ctx.draftPicks.find((p) => p.id === id)
      if (!pick) throw new DriverError('plan', `unknown pick #${id}`)
      const origin = pick.originalTeamId === side.teamId ? 'Own' : pick.originalTeamName
      assets.push({ teamIdx, kind: 'pick', matchText: `${pick.year} Rd${pick.round} — ${origin}` })
    }
  })
  return { teams, assets }
}

// --- Site window registry: SiteFrame registers a getter, like registerSiteReloader. ---

let getSiteWindow: (() => Window | null) | null = null

export function registerSiteWindow(fn: (() => Window | null) | null): void {
  getSiteWindow = fn
}

// Text anchors reverse-engineered from the live site (bundle index-f37uXJQJ.js, verified by
// the Phase 0 spike). If the site ships new markup, these break LOUDLY via DriverError —
// this block is the single place to update.
const ANCHOR = {
  standingsRecord: /\d+-\d+$/, // landing team buttons end in a W-L record
  selectTeam: /^select team/i, // empty-slot dropdown trigger
  dropdownContainer: '.relative', // trigger's positioning wrapper
  dropdownMenu: 'div.absolute', // the menu the trigger appends when opened
  // Each roster panel header shows the team salary ("Total: $201.7M"). Case-sensitive so
  // the validation strings ("New total: $…") can never match.
  panelMarker: 'Total: $',
  keepTrade: /keep trade/i, // the site's own commit button
}

// Tests shorten these; production polls every 100ms up to 8s per step.
export const driverTiming = { intervalMs: 100, timeoutMs: 8000 }

function siteDocument(): Document {
  const win = getSiteWindow?.()
  if (!win?.document) throw new DriverError('site-frame', 'the site frame is not available')
  return win.document
}

function textOf(el: Element): string {
  return (el.textContent ?? '').trim()
}

function allButtons(d: Document): HTMLButtonElement[] {
  return [...d.querySelectorAll('button')]
}

function findButton(d: Document, re: RegExp): HTMLButtonElement | null {
  return allButtons(d).find((b) => re.test(textOf(b))) ?? null
}

function leaves(root: Element): Element[] {
  return [...root.querySelectorAll('*')].filter((el) => el.children.length === 0)
}

async function waitFor<T>(step: string, pred: () => T | null | undefined | false): Promise<T> {
  const started = Date.now()
  for (;;) {
    let value: T | null | undefined | false
    try {
      value = pred()
    } catch {
      value = undefined
    }
    if (value) return value
    if (Date.now() - started >= driverTiming.timeoutMs) throw new DriverError(step)
    await new Promise((r) => setTimeout(r, driverTiming.intervalMs))
  }
}

async function tryWait(pred: () => unknown, ms: number): Promise<boolean> {
  const started = Date.now()
  for (;;) {
    try {
      if (pred()) return true
    } catch {
      // keep polling
    }
    if (Date.now() - started >= ms) return false
    await new Promise((r) => setTimeout(r, driverTiming.intervalMs))
  }
}

// Click-and-verify with retry. An in-place navigation (our reset) can swap the iframe's
// document AFTER an element was found but BEFORE the click took effect — the click then
// lands on a detached DOM and silently does nothing. Re-finding on the (new) document and
// clicking again makes the step navigation-proof.
async function clickUntil(
  step: string,
  find: () => HTMLElement | null | undefined,
  confirm: () => unknown,
): Promise<void> {
  const deadline = Date.now() + driverTiming.timeoutMs
  for (;;) {
    const el = await waitFor(step, find)
    el.click()
    const confirmBudget = Math.min(1500, Math.max(driverTiming.intervalMs, deadline - Date.now()))
    if (await tryWait(confirm, confirmBudget)) return
    if (Date.now() >= deadline) throw new DriverError(step, 'click had no visible effect')
  }
}

// A team's panel = the largest ancestor of its "Total: $…" salary marker that still
// contains exactly ONE such marker — i.e. the whole team column, stopping before the
// container that holds both teams. The marker is matched as the MINIMAL element containing
// the text (leaf splitting like <span>Total:</span><span>$201.7M</span> doesn't matter).
// Not anchored on hint text: the site's hints disappear once a panel has assets selected.
function panelFor(d: Document, team: PlanTeam): Element | null {
  const hasMarker = (el: Element) => (el.textContent ?? '').includes(ANCHOR.panelMarker)
  const markers = [...d.body.querySelectorAll('*')].filter(
    (el) => hasMarker(el) && ![...el.children].some(hasMarker),
  )
  for (const marker of markers) {
    let candidate: Element | null = null
    let cursor = marker.parentElement
    while (cursor && cursor !== d.body) {
      if (markers.filter((m) => cursor!.contains(m)).length > 1) break
      candidate = cursor
      cursor = cursor.parentElement
    }
    if (candidate && (candidate.textContent ?? '').includes(team.abbreviation)) return candidate
  }
  return null
}

function findRowButton(panel: Element, matchText: string): HTMLButtonElement | null {
  const leaf = leaves(panel).find(
    (el) => textOf(el) === matchText || textOf(el).startsWith(matchText),
  )
  return (leaf?.closest('button') as HTMLButtonElement | null) ?? null
}

function occurrences(panel: Element, needle: string): number {
  return (panel.textContent ?? '').split(needle).length - 1
}

// Reset = in-place navigation back to the trade machine route. The site persists no draft,
// so this always yields a clean builder — and also recovers when the user navigated the
// iframe to another page.
async function resetToLanding(): Promise<void> {
  const win = getSiteWindow?.()
  if (!win) throw new DriverError('site-frame', 'the site frame is not available')
  win.location.replace('/')
  await waitFor('landing', () => {
    const d = siteDocument()
    return d.readyState === 'complete' && allButtons(d).some((b) => ANCHOR.standingsRecord.test(textOf(b)))
  })
}

async function applyPlan(plan: BuilderPlan): Promise<void> {
  // Slot 1: the landing standings list — one button per team, ending in its W-L record.
  // Retried because the reset navigation can swap the document mid-step.
  const findTrigger = () => allButtons(siteDocument()).find((b) => ANCHOR.selectTeam.test(textOf(b)))
  await clickUntil(
    `select ${plan.teams[0].abbreviation}`,
    () =>
      allButtons(siteDocument()).find(
        (b) => ANCHOR.standingsRecord.test(textOf(b)) && textOf(b).includes(plan.teams[0].abbreviation),
      ),
    findTrigger,
  )

  // Slot 2: the "Select team…" dropdown that appears once slot 1 is filled.
  const trigger = await waitFor('open team dropdown', findTrigger)
  trigger.click()
  const menu = await waitFor('team dropdown menu', () =>
    trigger.closest(ANCHOR.dropdownContainer)?.querySelector(ANCHOR.dropdownMenu),
  )
  const teamBButton = [...menu.querySelectorAll('button')].find((b) =>
    textOf(b).includes(plan.teams[1].name),
  )
  if (!teamBButton) throw new DriverError(`select ${plan.teams[1].abbreviation}`, 'team missing from dropdown')
  teamBButton.click()

  // Both roster panels must render before any row can be toggled.
  await waitFor('rosters loaded', () => {
    const d = siteDocument()
    return panelFor(d, plan.teams[0]) !== null && panelFor(d, plan.teams[1]) !== null
  })

  // Toggle each asset row and verify it landed (its text shows up again in the panel's
  // trading-out strip) — the per-step check is what makes half-applies impossible to miss.
  for (const asset of plan.assets) {
    const team = plan.teams[asset.teamIdx]
    const step = `add ${asset.matchText}`
    const row = await waitFor(step, () => {
      const panel = panelFor(siteDocument(), team)
      return panel ? findRowButton(panel, asset.matchText) : null
    })
    const panelBefore = panelFor(siteDocument(), team)
    const before = panelBefore ? occurrences(panelBefore, asset.matchText) : 0
    row.click()
    await waitFor(`verify ${asset.matchText}`, () => {
      const panel = panelFor(siteDocument(), team)
      return panel !== null && occurrences(panel, asset.matchText) > before
    })
  }
}

// Applies a plan (or, with null, just resets the builder). Best-effort cleanup on failure:
// one reset attempt so a half-built trade isn't left on screen, then the error propagates.
export async function applyPlanToBuilder(plan: BuilderPlan | null): Promise<void> {
  await resetToLanding()
  if (!plan) return
  try {
    await applyPlan(plan)
  } catch (err) {
    try {
      await resetToLanding()
    } catch {
      // the original error is the one that matters
    }
    throw err
  }
}

// Clicks the site's own "Keep Trade" — its native commit (writes committed-trades:v1 and
// re-renders live, no reload; verified in the Phase 0 spike). Assumes the builder already
// shows the draft (call applyPlanToBuilder first).
export async function commitViaSiteButton(): Promise<void> {
  const button = await waitFor('find keep trade', () => {
    const b = findButton(siteDocument(), ANCHOR.keepTrade)
    return b && !b.disabled ? b : null
  })
  button.click()
  // The site clears the builder after committing — the button disappearing is the signal.
  await waitFor('commit applied', () => findButton(siteDocument(), ANCHOR.keepTrade) === null)
}

// --- Synced-key marker: which draft shape the builder is known to reflect. ---
// (JSON of TradeDraft.sides, or null for a clean builder.) The sync hook reads it to skip
// redundant replays; the commit flow marks it clean because the site's own "Keep Trade"
// already resets the builder — no reset navigation needed after a native commit.

let builderSyncedKey: string | null = null

export function markBuilderSynced(key: string | null): void {
  builderSyncedKey = key
}

export function getBuilderSyncedKey(): string | null {
  return builderSyncedKey
}

// --- Latest-wins serialization: one replay at a time; superseded plans are skipped. ---

let latestTicket = 0
let chain: Promise<unknown> = Promise.resolve()

export function syncBuilder(plan: BuilderPlan | null): Promise<'applied' | 'superseded'> {
  latestTicket += 1
  const ticket = latestTicket
  const run = chain.then(async () => {
    if (ticket !== latestTicket) return 'superseded' as const
    await applyPlanToBuilder(plan)
    return 'applied' as const
  })
  chain = run.catch(() => {})
  return run
}
