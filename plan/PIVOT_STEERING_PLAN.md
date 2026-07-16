# Pivot Steering Plan — One-shot NL trades that fill the REAL site's trade builder

> Approved 2026-07-16. This is the working reference for executing the pivot. The living
> architecture doc remains `plan/notes.md`; this file steers this specific pivot from decision to
> shipped. Status of each phase is tracked here as work lands.

## The target product

The user opens the app (real bball-gm.com in an iframe + chat sidebar) and types one sentence:

> "Lakers trade LeBron and a 2027 first-round pick to Boston for Tatum and Brown"

Then:
1. **The real site's trade machine fills itself in** — team dropdowns get selected, the named
   players/picks get clicked into the trade on the correct sides, exactly as a human would do it.
   Routing is automatic: each asset lands on the side of the team that actually owns it.
2. **The site validates live** (its own "Trade Valid"/"Trade Invalid" panel) and the chat reports
   the CBA verdict in plain language.
3. The user refines conversationally ("remove Brown", "add a 2028 second") — each edit re-syncs
   the real builder. The existing multi-turn flow still works and drives the same GUI.
4. "Commit the trade" → the same confirmation card as today; confirming **clicks the site's own
   "Keep Trade" button** — the trade takes effect natively, live, no page reload.
5. Deterministic and honest throughout: no LLM; ambiguity → one clarification question
   (all-or-nothing — a half-understood trade is never applied); DOM drift → clear error, chat
   draft intact, localStorage commit as automatic fallback.

In short: **the chat becomes a natural-language remote control for the real site's trade builder.**

## User-approved decisions (2026-07-16)

| Decision | Choice |
|---|---|
| Which GUI fills in | The REAL site's trade builder in the iframe (same-origin DOM automation) — not our overlay/replica |
| NL parsing | Rule-based, extend existing NLU + gazetteer — **no LLM** (unchanged core principle) |
| Trade scope | Two-team only (site natively supports 2–4 with per-asset routing; destinations auto-assign with 2 teams) |
| Multi-turn flow | Kept alongside one-shot parsing; incremental edits also project into the site builder |
| DOM-layer verification | Opt-in Playwright e2e spec (`npm run test:e2e`, never in the default suite) |

## Spike findings that unlock this (2026-07-16, bundle `index-f37uXJQJ.js`)

These **supersede** the "DOM puppeteering rejected" note in `plan/notes.md` (pivot section) — that
call predated the same-origin proxy, which now gives parent JS full access to the iframe DOM.

- Builder state is one React state: `{ sendingPlayers: {teamId: playerId[]}, sendingPicks,
  playerDest, pickDest, usingException }` + a 2–4 slot team array. With exactly 2 teams selected,
  destinations auto-assign to the other team.
- Interaction model: "Select team…" Radix dropdowns per slot; **clicking roster rows toggles
  assets** into the trade ("Click players to add to trade").
- The site auto-validates: 300ms-debounced `POST /api/trades/validate` whenever ≥2 teams and ≥1
  asset; renders "Trade Valid"/"Trade Invalid" + "Why the trade fails".
- The site's own **"Keep Trade"** button commits: merges into `committed-trades:v1` localStorage
  AND updates live React state, then resets the builder — **no iframe reload needed**.
- No `data-testid` anywhere; anchors must be text/role-based ("Select team…", "Keep Trade", etc.).

## Architectural stance

- Chat's `state.tradeDraft` stays the **single source of truth**. The site builder is a
  **projection**: every draft mutation triggers an idempotent full replay (reset + rebuild) into
  the iframe. No diffing of clicks.
- Driver failure never mutates or rolls back chat state: fail-loud chat message + a
  `siteSync: 'failed'` flag. Never silent, never partial-and-quiet.
- Chat replay is **last-writer-wins** over manual clicks in the site builder. No read-back of the
  site's in-memory builder state (out of scope). The existing localStorage poller still narrates
  *committed* changes made manually in the site.

## Phases

### Phase D — Documentation first (this commit) — DONE when this file + END_OF_SESSION update land
`plan/PIVOT_STEERING_PLAN.md` (this file), `plan/END_OF_SESSION.md` updated, pointer in
`plan/notes.md`.

### Phase 0 — Browser spike (blocking; no product code)
Drive the real builder via a real browser on the dev server. Record in a dated `plan/notes.md`
section:
1. Which event sequence drives the Radix team Select — pointer events
   (`pointerdown` on trigger → portal opens → click `[role="option"]`) vs keyboard fallback
   (focus trigger → Enter/ArrowDown → Enter). One must be proven before any driver code.
2. Whether plain `element.click()` toggles roster player/pick rows.
3. Exact visible text of pick rows (match strings) and per-team roster panel anchors.
4. Reset affordance (clear button vs re-select vs iframe reload); "Keep Trade" enablement
   conditions and post-click behavior.

**Kill-switch:** if neither sequence drives the Selects, the projection falls back to
overlay-only (TradeTray stays as-is); Phases 1–2 and the commit change still ship.

### Phase 1 — NLU: `propose_trade` grammar (`src/chat/nlu.ts`)
```ts
| { intent: 'propose_trade'; teamA: Resolution<Team> | null; teamB: Resolution<Team> | null;
    outAssets: AssetPhrase[]; inAssets: AssetPhrase[] }
// AssetPhrase = { raw: string; kind: 'player'|'pick'; player?: Resolution<Player>; pick?: PickPhrase }
```
- Patterns: (P1) `<teamA> trades/sends <assets> to <teamB> for <assets>`;
  (P2) `trade/send <assets> to <teamB> for <assets>` (teamA inferred);
  (P3) `trade <assets> for <assets>` (both teams inferred from asset ownership).
- Mechanics: split on first ` for `; a trailing ` to <team>` in the out-segment yields teamB;
  segments split on `,` / `and` / `plus`; pick-cue phrases (`pick|first|1st|second|2nd|round|
  rounder|20\d\d`) go through a **relaxed `detectPick`** (no longer requires the literal token
  "pick" — also improves `add_asset`; needs non-regression tests), else `resolvePlayer`.
- **Ordering in `parseMessage`:** inside the trade block keep clear/commit/validate checks first,
  then try `tryParsePropose`, then the existing start/add/remove/show branches — otherwise
  "Lakers trade LeBron to Boston for Tatum" is swallowed by the two-team `start_trade` fallback.
  Also try it before the top-level `add/send` branch. Existing `tests/chat/nlu.test.ts` runs
  untouched as the non-regression gate.

### Phase 2 — Controller/actions/reducer (independently shippable)
`src/chat/controller.ts`, `src/actions/actionLayer.ts`, `src/state/{types.ts,appReducer.tsx}`,
`src/chat/narrator.ts`:
- `handleProposeTrade` — all resolution pure and pre-dispatch. Active draft → refuse (same as
  `start_trade`). Named teams via `resolveOrClarify`; inferred teams from resolved players'
  current `teamId` (effective view). Pick-only unattributed segment or teamA === teamB →
  clarification.
- Picks resolved via `resolvePickPhrase` helper extracted from `handleAddPick`'s candidate
  filtering.
- **Routing is fact-based:** each asset goes on the side of its actual current team (same rule
  `add_asset` uses); narration shows the true direction. Player on neither team → clarification.
- **All-or-nothing:** any unresolved asset/team → dispatch nothing; ONE clarification message
  listing every failing phrase + suggestions. Partial application would violate "never guess".
- Success → single composite `TRADE_PROPOSED` event → reducer builds the whole `TradeDraft`
  atomically → auto-run `validateTradeDraft` (mirrors the site's auto-validate; commit gate works
  without an extra turn).

### Phase 3 — `src/services/siteDriver.ts` (new)
Pure planner + injectable DOM executor:
```ts
draftToPlan(draft, {players, draftPicks, teams}): BuilderPlan   // pure, offline-testable
registerSiteWindow(fn)                                          // SiteFrame onLoad, like registerSiteReloader
applyPlanToBuilder(plan | null): Promise<void>                  // null = reset only; throws DriverError{step}
commitViaSiteButton(): Promise<void>
```
- `waitFor(pred, {timeoutMs: 8000})` for: builder root, listbox portal, roster panel after team
  select, asset-visible-in-summary after each toggle, builder reset after commit.
- `ensureTradePage()` — reload iframe to `/` if the user navigated it elsewhere.
- Text anchors centralized in one constants block (single place to fix on site updates).
- Latest-wins single-flight replay queue (a newer draft supersedes any queued one).
- **Half-apply policy: fail-loud + best-effort cleanup** — on step failure attempt one
  `resetBuilder()`, then throw; caller posts "couldn't operate the site's trade builder (step …);
  your chat trade is intact, the site view may be out of sync".

### Phase 4 — Sync wiring + TradeTray
- `useSiteBuilderSync` hook in `App.tsx` (next to the existing `subscribeSiteChanges` effect):
  watches `tradeDraft.sides` (stringified key so `TRADE_VALIDATED` doesn't re-replay; ~250ms
  debounce) → `applyPlanToBuilder(...)`, or `null` when the draft clears. A state subscriber, not
  per-action wiring — covers propose/add/remove/clear/commit-reset automatically and preserves
  the single-action-layer principle.
- New `siteSync: 'synced'|'syncing'|'failed'` state + `SITE_BUILDER_SYNCED` /
  `SITE_BUILDER_SYNC_FAILED` events (failure appends the fail-loud chat line).
- **TradeTray shrinks to a status chip** (assets now visible natively in the builder): "Trade in
  progress" + validation badge + out-of-sync warning. If the Phase 0 kill-switch fires, it stays
  as-is instead.

### Phase 5 — Commit: native "Keep Trade", localStorage fallback
Confirmation card + stale-draft JSON guard unchanged. `confirmPendingCommit` becomes async:
1. Stale check (as today).
2. `applyPlanToBuilder(plan)` (idempotent) → `commitViaSiteButton()`.
3. Success → new `siteBridge.acknowledgeExternalWrite()` re-baselines the poller (the native
   click writes storage from the site's code, so without this our own commit would be
   double-narrated) → dispatch `TRADE_COMMITTED` — **no reload**.
4. `DriverError` → fall back to today's exact `applyTradeToSite` + `reloadSiteFrame`, narrating
   the fallback in one line.

Rationale: the native path exercises the site's own commit (live state update, no flicker, immune
to schema drift); the schema-validated localStorage path stays as automatic fallback so commit can
never become impossible.

### Phase 6 — Playwright verification + docs
- Playwright dev dep, `playwright.config.ts`, opt-in `npm run test:e2e` (never in default
  run/CI): start dev server (real proxy), type a full trade sentence, assert both teams + assets
  appear inside the iframe's builder, confirm → builder resets and rosters reflect the trade.
- Docs: dated section in `plan/notes.md` (verified spike results, projection architecture, commit
  decision, last-writer-wins divergence story); update `plan/TESTS.md` (jsdom-vs-browser
  boundary), `README.md`, `plan/END_OF_SESSION.md`.

## Test plan

- **Offline (default `npm test`, stays deterministic):** nlu tests per pattern P1–P3 +
  multi-asset + relaxed-pick + fall-through/non-regression; controller tests for all-or-nothing,
  fact-based routing, team inference, pick ambiguity, auto-validate; reducer `TRADE_PROPOSED`;
  `draftToPlan` mapping; fake-executor driver tests (call sequence reset→selectA→selectB→toggles,
  timeout→`DriverError`, latest-wins queue, cleanup-on-failure); actionLayer commit tests (native
  success = no reload + poller re-baselined, driver failure → fallback, stale cancel unchanged).
- **Live:** existing `npm run test:live` (jsdom, API + localStorage) stays. The new Playwright
  `test:e2e` is the ONLY automated coverage of the Radix/DOM layer — jsdom cannot verify pointer
  sequences or the site's real rendering. This boundary is stated honestly in `plan/TESTS.md`.

## Risks

1. **Radix Selects ignoring untrusted events** — highest risk; resolved by Phase 0 before any
   driver code; kill-switch defined.
2. **Site bundle updates breaking text anchors** — fail-loud `DriverError` + localStorage commit
   fallback + anchors in one constants block.
3. Async roster loading after team select — `waitFor` with tunable timeout.
4. `detectPick` relaxation touching `add_asset` phrasing — non-regression tests.

## Do-not-regress (inherited, still binding)

No LLM / external AI API; never guess — clarify; templates-only narration; no backend code;
confirmation-card guardrail for all writes; bridge never writes over schema-invalid stored
values; live/e2e tests never in the default suite.

## Status

- [x] Phase D — docs (this file, END_OF_SESSION, notes.md pointer)
- [x] Phase 0 — browser spike — **SUCCESS, kill-switch not needed**: no Radix in the builder
      flow; plain `.click()` drives team selection (standings buttons + custom dropdown), roster
      row toggles, and "Keep Trade" (no dialog, live update, no reload). Full findings in
      `plan/notes.md` "Phase 0 spike" section.
- [x] Phase 1 — propose_trade grammar (P1/P2/P3 + relaxed detectPick; non-regression green)
- [x] Phase 2 — controller/reducer one-shot flow (all-or-nothing, fact-based routing,
      auto-validate; independently shippable and committed as such)
- [x] Phase 3 — siteDriver (draftToPlan + replay + Keep Trade + latest-wins; offline tests run
      against a jsdom FakeSite implementing the recorded contract)
- [x] Phase 4 — sync wiring (useSiteBuilderSync state subscriber, siteSync state) + TradeTray
      shrunk to a status chip
- [x] Phase 5 — native commit (site's own "Keep Trade", no reload) + acknowledgeExternalWrite
      poller re-baseline + localStorage fallback (narrated)
- [x] Phase 6 — Playwright e2e `npm run test:e2e` PASSING against the real site (2026-07-16);
      docs updated (notes.md implementation section, TESTS.md boundary, README)

**Outcome:** the target UX works end-to-end. Real-DOM lessons that weren't in the spike are
recorded in `plan/notes.md` ("hard-won real-DOM facts") — read them before touching `ANCHOR`.
