# AI Plan — Implementation Plan (Approved)

> Unified from `plan/notes.md` (original architecture/action plan, approved 2026-07-15) and
> `plan/PIVOT_STEERING_PLAN.md` (the follow-on real-site pivot, approved 2026-07-16). Both source
> files remain in `plan/` as the living, dated implementation log (day-by-day discoveries, hard-won
> real-DOM facts, follow-up fixes) — this file is the frozen "what was approved and why" plan.

---

## Part 1 — Original Plan (approved 2026-07-15)

### Goal
A chatbot that can perform every action the UI can perform, and every UI action is automatically
translated into a readable chat log message. Two-way sync between UI and chat.

### Core Principle: Simplicity Model
No LLM / external AI API anywhere in the architecture. Natural language understanding is
deterministic and rule-based (intent matching + gazetteer entity lookup). Whenever there's
uncertainty (unrecognized intent, ambiguous entity, missing slot, unknown error) — the bot asks
for clarification, it never guesses.

### Product Constraints
- UX should feel natural and comfortable, not over-engineered — no need for flashy effects. Concrete
  scenario: user opens the site, a small chat widget pops up; they type in it while seeing the main
  site live-update in the background as actions actually happen.
- Strong emphasis on test coverage and edge cases (entity not found, state changed between request
  and confirmation, unexpected API errors) — not just the happy path.
- Every API-derived response shown in chat must be formatted as readable text — **raw JSON is never
  shown to the user**. This applies both to write-action narration/errors and to read queries
  (`getTeams`, `getSalaryCap`, `getContractOptions`, etc).
- Assumption: most actions, concepts, and entities (players, teams, picks, contract types) are known
  in advance — this is a closed domain, not open-ended. This is what makes the rule-based approach
  realistic, and templated formatting sufficient.
- Scope: single browser tab, single user, no login. No requirement to sync state across multiple
  tabs/devices or between different users.

### API Reference (verified live, 2026-07-15)
- Basketball GM style NBA trade machine. Public REST API, no auth needed for GET.
- Base URL: `https://bball-gm.com/api`
- Endpoints: `/teams`, `/teams/{id}`, `/players`, `/players/{id}/contract-options`,
  `/players/{id}/sign` (POST), `/draft-picks`, `/salary-cap`, `/salary-cap/teams`,
  `/trades/validate` (POST) — the core "engine"
- Data is simulated (season 2026-27, cap $165M, fictional standings), not scraped real NBA data.
- `/trades/validate` encodes real NBA CBA-style trade legality rules (salary matching, apron
  restrictions, etc).
- **CORS verified open**: `access-control-allow-origin: *` on every endpoint, including the
  `OPTIONS` preflight for `POST /trades/validate`. The browser can call this API directly, no proxy
  needed — the key fact that makes the no-backend architecture below possible.

Key request/response shapes (Zod-validated upstream), discovered via a live spike:
- `POST /trades/validate` — request: `{ teams: [{ teamId, sendingPlayerIds, receivingPlayerIds,
  sendingPickIds, receivingPickIds }, ...] }` (min 2 team entries). Response: `{ isValid, teams: [{
  teamId, teamName, salaryOut, salaryIn, netSalaryChange, isValid, violations[], allowances[],
  newTotalSalary, newCapStatus }], summary, appliedRules[] }`. `violations`/`allowances`/`summary`/
  `appliedRules` are already human-readable English strings — the narrator renders them directly as
  bullet lists; a code→template dictionary is only needed for transport/validation-level errors.
- `POST /players/{id}/sign` — request: `{ years, firstYearSalary }`, valid values from
  `GET /players/{id}/contract-options` → `tiers[]` (`minimum`, `biannual`, `room-mle`, `mle`, `max`).
- Validation errors (all POST endpoints): HTTP 400, `{ error: "<JSON-stringified Zod issue array>" }`
  — the API client must parse the inner string and normalize to `{ code, message, details }`.
- `GET /teams`, `/teams/{id}`, `/players`, `/salary-cap`, `/salary-cap/teams`, `/draft-picks` — see
  `src/types/domain.ts` for the typed shapes as implemented.

### Initial intent list
| Intent | Kind | Example phrasings |
|---|---|---|
| `show_teams` | read | "show teams", "list teams", "standings" |
| `show_team` | read | "show the Celtics", "Boston roster", "who's on PHI" |
| `show_players` | read | "list players", "show free agents" |
| `show_player` | read | "who is Jaylen Brown", "show Paul George" |
| `show_salary_cap` | read | "salary cap", "cap info", "luxury tax line" |
| `show_contract_options` | read | "contract options for X", "what can we offer X" |
| `sign_player` | **write** | "sign X", "sign X to the minimum" |
| `start_trade` | write (local) | "start a trade between X and Y", "trade with Y" |
| `add_asset` | write (local) | "add X to the trade", "send X to Y" |
| `remove_asset` | write (local) | "remove X from the trade" |
| `show_trade` | read | "show the trade", "trade summary" |
| `validate_trade` | read (remote) | "validate the trade", "is this trade legal" |
| `clear_trade` | write (local) | "clear the trade", "cancel the trade" |
| `help` | read | "help", "what can you do" |

Only `sign_player` hits a state-changing remote endpoint → it is the one intent gated by the
confirmation card. Trade-draft actions mutate only local state; `validate_trade` is a POST but
read-only in effect, so it runs without a card. (`propose_trade` and `commit_trade` were added
later by the pivot in Part 2, following the same guardrail rule.)

### Stack Decision: Pure SPA, No Backend
**Resolved:** no backend server. The whole app is a client-side React SPA.

A backend is only needed when at least one of these is true: (1) a secret must be hidden from the
client, (2) the external API blocks direct browser calls (CORS), (3) state must be shared live
between multiple users/devices, or (4) heavy server-side computation is required. None apply here:
no secrets, CORS open, no multi-user/device sync requirement, and NLU is lightweight enough to run
client-side. This eliminates a Node/Express server, SSE, session cookies, and any server-side
session store.

**Stack**: React + TypeScript + Vite (no Next.js — no SSR/routing needs, no backend framework).
**State management**: React Context + `useReducer`, playing the role of both the "Action Layer"
(calls the bball-gm.com API directly) and the "Event Bus" (dispatching an action re-renders every
listening component — the mechanism behind two-way UI/chat sync, no network push required). **NLU**:
a plain TypeScript module building its gazetteer from `/players` and `/teams` at app load.

### Architecture

1. **Shared Action Layer** — the UI and the chat never call the bball-gm.com API through separate
   code paths; both call one shared TS module (`getTeams()`, `signPlayer()`, `validateTrade()`,
   `addAssetToTrade()`...) that runs in the browser. Prevents duplicated logic/guardrails; every
   action dispatches one unified domain event into the shared reducer; both the main UI and the
   Chat Narrator read from the same state — the two-way sync, no server round-trip.
2. **Natural Language → Structured API Calls (no LLM)** — rule-based intent matching + gazetteer
   entity lookup. Pipeline: intent matching (keyword/regex, not embeddings) → entity extraction
   (exact gazetteer lookup first, fuzzy/Levenshtein only to *suggest* candidates, never auto-pick)
   → confidence gate (unrecognized intent or ambiguous/missing entity → clarification, never a
   guess) → read actions execute on a confident match; write actions always go through the
   guardrail even when the match is confident. Explicit non-goals: multiple/conditional requests
   per message, "magic" resolution of unclear phrasing, keystroke-level live parsing.
3. **UI Actions → Chat Translation, and Read-Query Responses** — deterministic templates only, for
   both domain-event narration and read-query responses (`getTeams`, `getSalaryCap`, etc.) — never
   raw JSON. Complex events (e.g. `TradeValidated` with multiple CBA violations) render as bullet
   lists. Actions coming from chat itself also get a narration line, making the feed a complete
   activity log.
4. **Building a Trade — Multi-turn / Slot-filling** — every chat message adds/removes one asset (a
   whole trade wasn't originally expected to parse from one message — see Part 2 for the one-shot
   grammar added later). `TradeDraft` held in the reducer state: `{ id, sides: [{ teamId,
   playersOut, picksOut }, ...], status, lastValidation }`. Small separate actions
   (`startTradeDraft`, `addAssetToTrade`, `removeAssetFromTrade`, `validateTrade`, `proposeTrade`).
   The same `TradeDraft` state drives the trade-building UI. Missing slot → clarification text.
5. **External Dependencies** — none. No external AI API anywhere; the browser talks directly to
   bball-gm.com (CORS-open, verified).
6. **Guardrail for State-Changing Actions** — every write capability is flagged
   `requiresConfirmation`; on a confident match the Action Layer builds a pending-action card with
   resolved real entities (not a description) instead of executing; only an explicit UI button (not
   free-text "yes") triggers execution; if state changed between request and confirmation, the
   action is cancelled and requires re-confirmation. Read actions execute immediately.
7. **Translating API Errors to Friendly Language** — API Client normalizes all errors to
   `{ code, message, details }`; a dictionary of violation code → template for common scenarios; an
   unrecognized error code falls back to showing the raw structured details (not a guessed
   phrasing) — consistent with "never guess, always clarify".

### Key Decisions (all closed)
| # | Decision | Resolution |
|---|-----------|------------|
| 1 | External LLM/AI API | **No** — simplicity model, rule-based only |
| 2 | Where trade-validation logic lives | **Upstream only** — call `/trades/validate` on every change (debounced), no local CBA rule duplication |
| 3 | Narration approach | **Templates only** |
| 4 | Real-time transport | **N/A — no backend.** State lives in one React reducer shared by the UI and chat widget in the same tab; updates propagate via normal React re-render |
| 5 | Action granularity | **Small actions** (`addAssetToTrade` etc.), not one giant action |
| 6 | Confirmation UX | **Explicit UI card**, never free-text |
| 7 | Session/identity model for TradeDraft | **N/A — no backend session.** Browser memory (React state), optionally `sessionStorage`-mirrored |
| 8 | Handling unrecognized requests | **Clarification text, never a guess** — the overarching principle of this whole document |
| 9 | Backend vs. pure SPA | **Pure SPA, no backend** — CORS fully open, no secrets, no multi-user sync requirement, no heavy compute |
| 10 | State management library | **React Context + `useReducer`**, no external library — at this scale the extra re-render cost has no real impact and Zustand's benefit (fine-grained subscriptions) doesn't apply |

### Known Challenges / Risks (as of the original plan)
1. `/trades/validate` schema unknown at plan time — resolved by the Phase 0 spike (documented
   above); bonus finding: violations/allowances are already human-readable strings.
2. Keyword/phrasing coverage requires ongoing maintenance — no deep-learning generalization.
3. Entity-resolution edge cases (nicknames, typos, similar names) — gazetteer+fuzzy covers a
   reasonable range; some cases will always fall into "clarification" by design.
4. Guardrails vs. friction balance — a product decision, not just technical.
5. Multi-team trades (3+ teams) would need the slot-filling flow and keyword list to grow (out of
   scope for this build — two-team trades only, see Part 2).
6. No multi-tab/multi-device sync (by design/non-goal).

**Non-goals:** multiple/conditional requests per message; automatic resolution of semantically
unclear phrasing without clarification; keystroke-level live parsing; multi-tab/multi-device sync.

### Folder Structure (as planned; matches what shipped)
```
src/
  components/          # UI components
  chat/                 # NLU + narration (nlu.ts, gazetteer.ts, narrator.ts, templates.ts)
  actions/               # actionLayer.ts
  services/              # bballGmClient.ts, siteDriver.ts, siteBridge.ts (services added by the pivot)
  state/                 # appReducer.tsx, types.ts, useSiteBuilderSync.ts (added by the pivot)
  types/                 # domain.ts — Player, Team, TradeDraft shared types
tests/
  # mirrors src/ structure, e.g. tests/chat/nlu.test.ts
```

### Documentation & Git Workflow
- `plan/notes.md` is the living architecture/decision log (dated, newest first); this file
  (`docs/ai-plan.md`) is the frozen approved-plan summary; `README.md` covers setup/run only.
- **Branching**: `main` + one branch per feature, merged via PR.
- **Commit granularity**: commit after every small/medium change — the PR history should show a
  meaningful, readable number of commits, not one giant squashed commit.
- **Commit messages**: short, clear, in English, conventional-commit prefixes (`feat:`, `fix:`,
  `docs:`, `refactor:`, `test:`).
- **CI**: simple build+test on push — no deployment pipeline needed beyond static hosting.

### Original Action Plan (phases 0–4)
- **Phase 0 — Discovery**: spike the `/trades/validate` schema; define the initial intent list. ✅
- **Phase 1 — Setup**: decide folder layout/conventions/git workflow; scaffold Vite + React + TS. ✅
- **Phase 2 — Core Implementation**: Action Layer + API client → reducer/state → NLU (intent
  matching + gazetteer) + narrator/templates → UI components wired to shared state. ✅
- **Phase 3 — Testing**: basic tests alongside implementation (Phase A, see `docs/qa-plan.md`);
  deep/edge-case tests as a later pass (Phase B). ✅ (Phase A); Phase B partially covered
  incidentally, dedicated adversarial pass still open (see `docs/end-of-session.md`).
- **Phase 4 — Ship**: deploy to Vercel (static hosting, no serverless functions); write `README.md`
  (run locally, hosting, architecture overview, live demo link). ✅

---

## Part 2 — Pivot Plan: One-shot NL trades that fill the REAL site's trade builder (approved 2026-07-16)

### Why this pivot
Frontend spike findings on the real bball-gm.com bundle showed the site's user-visible mutations
are client-side only (localStorage, versioned keys), read only at boot, with no `storage` listener
or postMessage API, and the site is iframe-able (no X-Frame-Options/CSP). The user's actual
requirement was for the chat to operate the **real** site with visible changes — not a replica of
it. This superseded the original plan's implicit assumption of a separate/replica presentation
layer (`Roster`/`TradeBuilder`/`SalaryCapView` components, later removed — kept in git history).

### The target product
The user opens the app (real bball-gm.com in an iframe + chat sidebar) and types one sentence, e.g.
"Lakers trade LeBron and a 2027 first-round pick to Boston for Tatum and Brown":
1. The real site's trade machine fills itself in — team dropdowns selected, named players/picks
   clicked into the trade on the correct sides, exactly as a human would do it, with automatic
   fact-based routing (each asset lands on the side of the team that actually owns it).
2. The site validates live (its own "Trade Valid"/"Trade Invalid" panel) and the chat reports the
   CBA verdict in plain language.
3. The user refines conversationally ("remove Brown", "add a 2028 second") — each edit re-syncs the
   real builder. The existing multi-turn flow still works and drives the same GUI.
4. "Commit the trade" → the same confirmation card as before; confirming clicks the site's own
   "Keep Trade" button — the trade takes effect natively, live, no page reload.
5. Deterministic and honest throughout: no LLM; ambiguity → one clarification question
   (all-or-nothing — a half-understood trade is never applied); DOM drift → clear error, chat draft
   intact, localStorage commit as automatic fallback.

### User-approved decisions
| Decision | Choice |
|---|---|
| Which GUI fills in | The REAL site's trade builder in the iframe (same-origin DOM automation) — not our overlay/replica |
| NL parsing | Rule-based, extend existing NLU + gazetteer — no LLM (unchanged core principle) |
| Trade scope | Two-team only (site natively supports 2–4 with per-asset routing; destinations auto-assign with 2 teams) |
| Multi-turn flow | Kept alongside one-shot parsing; incremental edits also project into the site builder |
| DOM-layer verification | Opt-in Playwright e2e spec (`npm run test:e2e`, never in the default suite) |

### Spike findings that unlocked this (2026-07-16)
These supersede the earlier "DOM puppeteering rejected" call from Part 1 — that call predated the
same-origin proxy, which gives parent JS full access to the iframe DOM.
- Builder state is one React state: `{ sendingPlayers, sendingPicks, playerDest, pickDest,
  usingException }` + a 2–4 slot team array. With exactly 2 teams selected, destinations
  auto-assign to the other team.
- No Radix in the trade-builder flow — everything is plain `<button>` elements, plain `.click()`
  works everywhere. Team selection has two entry points (landing standings buttons, or a custom
  dropdown once a slot is filled). Clicking roster rows toggles assets into the trade.
- The site auto-validates: 300ms-debounced `POST /api/trades/validate` whenever ≥2 teams and ≥1
  asset; renders "Trade Valid"/"Trade Invalid" + "Why the trade fails".
- The site's own "Keep Trade" button commits immediately (no confirmation dialog on the site side):
  merges into `committed-trades:v1` localStorage AND updates live React state, no iframe reload.
- No `data-testid` anywhere; anchors must be text/role-based ("Select team…", "Keep Trade", etc.) —
  centralized in one `ANCHOR` constants block for easy fixing if the site redeploys.

### Architectural stance
- Chat's `state.tradeDraft` stays the single source of truth. The site builder is a projection:
  every draft mutation triggers an idempotent full replay (reset + rebuild) into the iframe. No
  diffing of clicks.
- Driver failure never mutates or rolls back chat state: fail-loud chat message + a
  `siteSync: 'failed'` flag. Never silent, never partial-and-quiet.
- Chat replay is last-writer-wins over manual clicks in the site builder. No read-back of the
  site's in-memory builder state (documented out of scope). The existing localStorage poller still
  narrates *committed* changes made manually in the site.

### Files / stack (implementation plan)
- `src/chat/nlu.ts` — `propose_trade` grammar: (P1) `<teamA> trades/sends <assets> to <teamB> for
  <assets>`; (P2) `trade/send <assets> to <teamB> for <assets>` (teamA inferred); (P3)
  `trade <assets> for <assets>` (both teams inferred from asset ownership); relaxed `detectPick`.
- `src/chat/controller.ts` / `src/actions/actionLayer.ts` / `src/state/{types.ts,appReducer.tsx}` —
  `handleProposeTrade`: all resolution pure and pre-dispatch; all-or-nothing (any unresolved
  asset/team → one combined clarification, nothing dispatched); fact-based routing; success →
  single composite `TRADE_PROPOSED` event → reducer builds the whole draft atomically → auto-runs
  `validateTradeDraft`.
- `src/services/siteDriver.ts` (new) — pure planner + injectable DOM executor: `draftToPlan`
  (pure, offline-testable), `registerSiteWindow`, `applyPlanToBuilder` (throws `DriverError{step}`),
  `commitViaSiteButton`. `waitFor(pred, {timeoutMs})` for builder root/portal/roster
  panel/asset-visible/reset. Latest-wins single-flight replay queue. Half-apply policy: fail-loud +
  best-effort cleanup (one `resetBuilder()` attempt, then throw).
- `src/state/useSiteBuilderSync.ts` — watches `tradeDraft.sides` (~250ms debounce) →
  `applyPlanToBuilder`, or `null` when the draft clears. New `siteSync: 'synced'|'syncing'|'failed'`
  state. `TradeTray` shrinks to a status chip (assets now visible natively in the builder).
- Commit: `confirmPendingCommit` becomes async — stale check (unchanged) →
  `applyPlanToBuilder` (idempotent) → `commitViaSiteButton()` → success re-baselines the poller via
  `siteBridge.acknowledgeExternalWrite()` → dispatch `TRADE_COMMITTED`, no reload; `DriverError` →
  fall back to the existing `applyTradeToSite` + `reloadSiteFrame`, narrated as a fallback.
- Playwright dev dependency, opt-in `npm run test:e2e` (never in default run/CI): start dev server
  (real proxy), type a full trade sentence, assert both teams + assets appear inside the iframe's
  builder, confirm → builder resets and rosters reflect the trade.

### Test approach
See `docs/qa-plan.md` for the full breakdown. Summary: offline (`npm test`) covers nlu patterns
P1–P3, multi-asset/relaxed-pick/non-regression, controller all-or-nothing/fact-based
routing/team-inference/pick-ambiguity/auto-validate, reducer `TRADE_PROPOSED`, `draftToPlan`
mapping, fake-executor driver tests (call sequence, timeout, latest-wins, cleanup-on-failure),
actionLayer commit tests. Playwright `test:e2e` is the ONLY automated coverage of the real DOM
layer — jsdom cannot verify pointer sequences or the site's real rendering; this boundary is
stated honestly rather than hidden behind a false sense of jsdom coverage.

### Risks
1. Radix Selects ignoring untrusted events — highest risk at plan time; resolved by the Phase 0
   spike before any driver code was written (turned out moot — no Radix in the flow at all).
2. Site bundle updates breaking text anchors — mitigated by fail-loud `DriverError` + localStorage
   commit fallback + anchors centralized in one constants block.
3. Async roster loading after team select — mitigated with tunable `waitFor` timeouts.
4. `detectPick` relaxation touching `add_asset` phrasing — covered by non-regression tests.

### Do-not-regress (inherited from Part 1, still binding)
No LLM / external AI API; never guess — clarify; templates-only narration; no backend code;
confirmation-card guardrail for all writes; bridge never writes over schema-invalid stored values;
live/e2e tests never in the default suite.

### Status — all phases shipped and e2e-verified
- [x] Phase D — docs (steering plan, END_OF_SESSION, notes.md pointer)
- [x] Phase 0 — browser spike — SUCCESS, kill-switch not needed
- [x] Phase 1 — `propose_trade` grammar (P1/P2/P3 + relaxed `detectPick`; non-regression green)
- [x] Phase 2 — controller/reducer one-shot flow (all-or-nothing, fact-based routing, auto-validate)
- [x] Phase 3 — `siteDriver` (draftToPlan + replay + Keep Trade + latest-wins)
- [x] Phase 4 — sync wiring (`useSiteBuilderSync`, `siteSync` state) + `TradeTray` shrunk to a chip
- [x] Phase 5 — native commit (site's own "Keep Trade", no reload) + poller re-baseline + fallback
- [x] Phase 6 — Playwright e2e `npm run test:e2e` passing against the real site; docs updated

Full day-by-day implementation record (hard-won real-DOM facts, three same-day follow-up fixes —
view sync, intuitive "did you mean" names, conversational trade context) lives in `plan/notes.md`.
Current state and what's left: `docs/end-of-session.md`.
