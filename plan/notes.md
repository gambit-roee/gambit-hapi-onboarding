# Trade Machine Chatbot — Action Plan

> **2026-07-16 (later):** a follow-on pivot was approved — one NL sentence fills the REAL site's
> trade builder via same-origin DOM automation. Execution plan + user-approved decisions live in
> `plan/PIVOT_STEERING_PLAN.md`; its Phase 0 spike findings will be recorded here in a dated
> section. Note: the "DOM puppeteering rejected" line below is superseded (it predated the
> same-origin proxy; a fresh bundle spike showed the builder is drivable — see the steering plan).

## 2026-07-16 One-shot NL → real-builder pivot: IMPLEMENTED (all phases; e2e passing)

The full steering plan (`plan/PIVOT_STEERING_PLAN.md`) is implemented and verified end-to-end in a
real browser: one sentence ("trade X to the Lakers for Y") → `propose_trade` parse → atomic
`TRADE_PROPOSED` draft + auto-validate → `useSiteBuilderSync` replays the draft into the REAL
site's trade builder (iframe DOM clicks) → confirm card → native "Keep Trade" commit, no reload.

Architecture landed:
- `src/chat/nlu.ts` — `tryParsePropose` grammar (P1 `<team> trades X to <team> for Y`, P2 team
  inferred, P3 both inferred); relaxed `detectPick` (fires on "a 2027 first" without "pick").
- `src/chat/controller.ts` — `handleProposeTrade`: ALL-OR-NOTHING resolution (any failing phrase →
  one combined clarification, nothing dispatched), fact-based routing (asset joins its real
  owner's side), teams = named ∪ owners and must equal exactly 2, free agents refused; then
  auto-`validateTradeDraft`.
- `src/services/siteDriver.ts` — the projection driver: pure `draftToPlan` (players by exact name;
  picks by `"<year> Rd<round> — <Own|origin>"` label), `applyPlanToBuilder` = reset (in-place
  navigation to `/`) + replay with per-step `waitFor` verification, `commitViaSiteButton`,
  latest-wins `syncBuilder` queue, `DriverError{step}` fail-loud + one cleanup reset. Text anchors
  centralized in one `ANCHOR` block.
- `src/state/useSiteBuilderSync.ts` — state subscriber (NOT per-action wiring) watching
  `tradeDraft.sides`, 250ms debounce; `siteSync: synced|syncing|failed` in app state; failures
  append a visible error line, never roll back chat state. Last-writer-wins over manual builder
  clicks (documented non-goal: no read-back of the site's in-memory draft).
- Commit (`actionLayer.confirmPendingCommit`, now async): stale-draft guard unchanged → replay →
  click the site's own "Keep Trade" → `siteBridge.acknowledgeExternalWrite()` re-baselines the
  poller (also fixed a latent bug: `writeKey` refreshed the raw snapshot but not the subscriber's
  diff baseline, so a later genuine change would have re-narrated our own write) → NO reload.
  On `DriverError`: falls back to the schema-validated `applyTradeToSite` + reload, narrated.

Hard-won real-DOM facts (from making the Playwright e2e pass — update `ANCHOR` if the site ships
new markup):
- The reset navigation swaps the iframe document mid-step; a click found on the OLD document
  silently does nothing. Fix: `clickUntil` (click → verify effect → re-find + re-click).
- The per-panel "Click players to add to trade" hint DISAPPEARS once that panel has assets — do
  not anchor panels on it. Panel anchor = minimal element containing `"Total: $"` (case-sensitive;
  "New total: $…" must not match), expanded to the largest ancestor with exactly one such marker.
- "TRADING OUT" is CSS uppercase; the text is "Trading Out".

Verification: 114 offline tests (incl. driver tests against a jsdom FakeSite that mimics the
recorded interaction contract) + `npm run test:e2e` (opt-in Playwright, real browser + real site
through the dev proxy) — passing 2026-07-16. jsdom can NOT verify the real DOM contract; only the
e2e can (see TESTS.md).

### Same-day follow-up 1: view sync — read queries drive the site's GUI
User feedback: "show a player/team doesn't show on the GUI." Added `siteDriver` view navigation
(spike-verified, read-only): header nav = plain `<a href>` links (SPA nav by clicking, page
components mount fresh); `/teams` cards are clickable divs that EXPAND IN PLACE showing the
roster; `/players` has a live `input[placeholder="Search players..."]` (drive via the native
value setter + `input` event), clickable `<tr>` rows opening a player-card popup, and a
"Free Agents" filter button; `/salary-cap` is static.
- New driver fns (`showTeamsOnSite`/`showTeamOnSite`/`showPlayersOnSite`/`showPlayerOnSite`/
  `showSalaryCapOnSite`) run through the same serialized chain as replays (`enqueueSiteTask` —
  ordered, never superseded). `hasSiteWindow()` gates the action layer: silent no-op without a
  frame (tests/boot), loud error line on a real drive failure.
- Controller: every read intent projects (`show_trade` re-projects the draft into the builder);
  a mid-draft view navigation appends a note — the builder rebuilds on the next trade action
  (idempotent full replays make the stale-marker window safe; decided with user).
- `awaitSiteReady()` (default 20s, `driverTiming.readyTimeoutMs`): the FIRST iframe load pulls
  the whole ~3MB bundle through the proxy and can exceed the 8s step budget — every drive now
  waits for the header nav to exist before operating. (Found via a failing e2e, not offline tests.)

### Same-day follow-up 3: conversational trade context (bare names follow the conversation)
User flow: "trade" opens the trade machine; then "poole and jokic" means trade assets; outside
a trade, a bare "jordan poole" means "show me this player".
- **Context rule**: trade context = `state.chatFocus === 'trade' || tradeDraft !== null`.
  Entered by bare "trade" (`TRADE_MACHINE_OPENED`, narrated once) or any draft; exited by
  clear/commit (reducer resets `chatFocus`). Views do NOT exit it; "who is X" works anywhere.
- **open_trade token rule** (nlu): inside the trade block, fires iff EVERY token is in
  `OPEN_TRADE_FILLER` (trade/trades/trading/machine/the/a/an/open/new/up/window/builder/please)
  — so "trade", "trade machine", "new trade" open it, while show/clear/commit/start/proposals
  keep their intents.
- **entity_mention** (nlu, final fallback before `unknown`): message splits on and/commas into
  short phrases (players/teams ≤3 tokens; pick phrases ≤6; fuzzy-only phrases count only at
  ≤2 tokens; any longer non-pick phrase → whole message stays unknown). The CONTROLLER gives
  it meaning: no context → single name views (near-miss → "did you mean → yes"), two teams →
  offer "start a trade…", several players/picks → offer the canonical "trade A for B" sentence
  (rendered from ownership-routed resolved sides — never applied directly); trade context →
  two teams start the trade, assets propose atomically (no draft) or add per-asset (draft, same
  semantics as the multi-turn add flow).
- The propose-trade resolution pipeline was extracted into a shared core (`ResolutionReport`,
  `resolveNamedTeams`/`resolveAssetPhrases`/`inferTeamPair`/`resolvePickAssets`/
  `buildSidesAndSummary`/`dispatchProposal`/`reportOrSuggest`) used by both paths.

### Same-day follow-up 2: intuitive names — combined "did you mean", accepted with "yes"
User feedback: "trade poole for george" must work. Token (first/last-name) matching already
resolved unique partial names; NEW: when a proposal fails and EVERY failing phrase has exactly
one candidate, the chat asks ONE question with the fully-corrected sentence and stores it as
`state.pendingSuggestion`; replying yes/yep/ok runs the corrected sentence (still clarification-
acceptance — commits keep the confirmation card). Any other reply discards it. Ambiguous names
(several candidates) keep the list-and-ask behavior, never a yes-flow.

## 2026-07-16 Phase 0 spike: the real builder IS drivable with synthetic events (verified headless)

Method: Playwright (headless Chromium) against the dev proxy, but **all interactions dispatched via
`page.evaluate` with plain untrusted JS** — the exact privilege level our parent-frame `siteDriver`
has. Playwright was only the harness/observer. Verified end-to-end: teams → players → auto-validate
("TRADE VALID") → "Keep Trade" → localStorage write + live re-render, **no reload**.

Findings (all verified, bundle `index-f37uXJQJ.js`):
1. **No Radix in the trade-builder flow at all** — the "DOM puppeteering rejected" concern is void.
   Everything is plain `<button>` elements and plain `.click()` works everywhere.
2. **Team selection, two entry points:** on the landing state, each team in the standings columns is
   a button (text like `2BOSBoston Celtics56-26` — match: contains abbrev + trailing `\d+-\d+`).
   Once a slot is filled, empty slots render a custom dropdown: trigger button with text
   `Select team…` inside a `div.relative`; clicking it appends a `div.absolute` menu (plus a
   `div.fixed.inset-0` backdrop) containing one button per team — click to select.
3. **Roster rows are buttons.** Leaf element with exact text = player name; closest `button`
   ancestor is the toggle. Clicking toggles the player in/out (checkbox + a chip in the panel's
   "TRADING OUT" strip). Pick rows: same, text format `"<year> Rd<round> — <origin>"` where origin
   is `Own` or a team nickname (e.g. `2028 Rd1 — 76ers`, `2031 Rd1 — Own`), with condition badges
   (Swap / Top-8 protected / Frozen (Stepien rule)) as siblings.
4. **Auto-validation:** banner text `TRADE VALID` / `Trade Invalid` (regex `/Trade Valid|Trade
   Invalid/i` on body text works); action row shows `Add Team / Share / Recap / Keep Trade`.
5. **"Keep Trade" commit:** immediate — NO confirmation dialog on the site. Writes
   `committed-trades:v1` (verified: `{"playerTeam":{"17297":14,"17342":2},"pickTeam":{}}`) and
   re-renders live: rosters swap, totals update, trade selection clears, teams stay selected, a
   `RESET MOVES` button appears in the header. **No reload needed.**
6. **Reset affordances:** an `✕` button beside each selected team header (clears the slot);
   `RESET MOVES` (header) clears all committed moves. Driver reset strategy: click each slot's `✕`
   (falls back to iframe reload if anchors drift).
7. Useful waitFor anchors: `Select team…` trigger; per-panel hint `Click players to add to trade`;
   player-name leaf nodes; the verdict banner; TRADING OUT chips.

Consequence for the steering plan (`plan/PIVOT_STEERING_PLAN.md`): Phase 3's driver needs no
pointer-event sequences or keyboard fallbacks — plain `.click()` + text anchors + waitFor. The
kill-switch is NOT needed. Phase 5's native commit is confirmed viable (and dialog-free).

## 2026-07-16 Pivot: chat + the REAL site (supersedes the replica-UI presentation layer)

The user's requirement: the chat must operate the actual bball-gm.com website with visible
changes — not a replica of it. Frontend spike findings (site bundle, verified live):
- The site's user-visible mutations are **client-side only**, in localStorage under versioned keys:
  `nba-trade-machine:committed-trades:v1` (`{ playerTeam: {playerId→teamId}, pickTeam: {pickId→teamId} }`),
  `nba-trade-machine:signed-fas:v2` (`[{ playerId, playerName, originalTeamId, signingTeamId,
  salary, contractYears, contractType }]`), `nba-trade-machine:salary-overrides:v1`.
- The site reads these keys **only at boot**; no `storage` listener, no postMessage API, no URL
  state. It is iframe-able (no X-Frame-Options/CSP). SPA routes: `/`, `/teams`, `/players`,
  `/salary-cap` (wouter). Built on Radix UI (relevant: DOM puppeteering was evaluated and
  rejected — unknown/minified DOM, untestable offline).

Resulting architecture (approved after trade-off discussion):
- **Same-origin proxy**: the real site is served at our origin root (Vite dev proxy locally,
  `vercel.json` rewrites in prod — still zero backend code); our app lives at `/app/`.
- **Iframe + chat sidebar**: `SiteFrame` renders the site; chat writes commits/signings using the
  site's own localStorage schemas (validate-first, fail-loud on mismatch — `siteBridge.ts`) and
  reloads the iframe; a poller diffs localStorage to narrate actions done in the site's UI.
- **TradeTray**: parent-side overlay showing the live draft (drafts don't exist on the site until
  committed). Zero dependence on the site's DOM.
- **Effective league view**: chat state keeps `basePlayers` (raw API) and `players` (base + site
  localStorage overlay) so chat answers always agree with what the site displays.
- New intent `commit_trade`, gated by the confirmation card and by a passing `/trades/validate`.
- The replica components (Roster/TradeBuilder/SalaryCapView) were removed (git history keeps them).
- **Upgrade path**: if the site team ships a `storage`-event listener or postMessage API (a
  ~5-line change on their side — worth requesting), the bridge drops the reload and becomes
  fully live-native. Schemas are reverse-engineered; an official frontend spec would firm them up.

Everything below this section is the original plan; its API reference, NLU/guardrail/narration
architecture, and decisions #1–#10 remain in force. Only the presentation layer changed.

---

## API Reference (verified live, 2026-07-15)
- Basketball GM style NBA trade machine. Public REST API, no auth needed for GET.
- Base URL: `https://bball-gm.com/api`
- Endpoints: `/teams`, `/teams/{id}`, `/players`, `/players/{id}/contract-options`,
  `/players/{id}/sign` (POST), `/draft-picks`, `/salary-cap`, `/salary-cap/teams`,
  `/trades/validate` (POST) — the core "engine"
- Data is simulated (season 2026-27, cap $165M, fictional standings), not scraped real NBA data.
- `/trades/validate` is the centerpiece — encodes real NBA CBA-style trade legality rules
  (salary matching, apron restrictions, etc). **Schema discovered via live spike (2026-07-15)** —
  see "Phase 0 Spike Results" below.
- **CORS verified open** (checked live via curl, 2026-07-15): `access-control-allow-origin: *` on
  every endpoint, including the `OPTIONS` preflight for `POST /trades/validate`
  (`access-control-allow-methods: GET,HEAD,PUT,PATCH,POST,DELETE`). The browser can call this API
  directly, no proxy needed. This is the key fact that makes the no-backend architecture below possible.

## Phase 0 Spike Results (2026-07-15, verified live)

### `POST /trades/validate` — request schema (Zod-validated upstream)
```jsonc
{
  "teams": [ // min 2 entries
    {
      "teamId": 23,
      "sendingPlayerIds": [16991],   // required, may be empty
      "receivingPlayerIds": [17329], // required, may be empty
      "sendingPickIds": [],          // required, may be empty
      "receivingPickIds": []         // required, may be empty
    },
    { "teamId": 2, ... }
  ]
}
```

### `POST /trades/validate` — response schema
```jsonc
{
  "isValid": false,
  "teams": [
    {
      "teamId": 2, "teamName": "Boston Celtics",
      "salaryOut": 0, "salaryIn": 57078728, "netSalaryChange": 57078728,
      "isValid": false,
      "violations": ["Boston Celtics are over the cap and cannot receive salary without sending salary out"],
      "allowances": ["Expanded TPE: Sending $54.1M, can receive up to $61.5M ..."],
      "newTotalSalary": 258748015,
      "newCapStatus": "Over Second Apron" // "Under Cap" | "Over Cap" | "Over Luxury Tax" | "Over First Apron" | "Over Second Apron"
    }
  ],
  "summary": "Trade is invalid. Boston Celtics do not satisfy salary matching requirements.",
  "appliedRules": ["NBA CBA 2023 (2026-27 season) — Art. VII §6(j) Traded Player Exception", ...]
}
```
**Key implication for error templates:** `violations`, `allowances`, `summary`, and `appliedRules`
are already human-readable English strings — not machine codes. So the narrator renders them
directly as bullet lists (per Architecture #3); the code→template dictionary planned in
Architecture #7 is only needed for *transport/validation-level* errors, not CBA violations.

### `POST /players/{id}/sign` — request schema
```jsonc
{ "years": 2, "firstYearSalary": 3290014 } // both required numbers
```
Valid values come from `GET /players/{id}/contract-options` → `tiers[]`
(`{ id, label, firstYearSalary, maxYears, eligible }`, tier ids: `minimum`, `biannual`,
`room-mle`, `mle`, `max`).

### Validation-error shape (all POST endpoints)
Malformed payloads return HTTP 400 with `{ "error": "<JSON-stringified Zod issue array>" }`.
The API client must attempt to parse that inner string and normalize to `{ code, message, details }`.

### Other verified response shapes
- `GET /teams` → array of `{ id, name, abbreviation, city, conference, division, primaryColor,
  secondaryColor, wins, losses, totalSalary, rosterCount, capSpace, isOverCap, isOverLuxuryTax,
  isOverFirstApron, isOverSecondApron }`
- `GET /teams/{id}` → same + `players: Player[]`
- `GET /players` → array (~506) of `{ id, name, teamId, teamName, teamAbbreviation, position, age,
  yearsExperience, salary, contractYears, yearsRemaining, contractType, birdRightsType,
  noTradeClause, playerOption, teamOption, signingStatus }` — `signingStatus: "active" | "free-agent"`;
  free agents keep a `teamId` (their last/rights team) with `salary: 0`
- `GET /salary-cap` → `{ season, salaryCap, luxuryTaxLine, firstApron, secondApron,
  minimumTeamSalary, minimumPlayerSalary, midLevelException, taxpayerMidLevel, biannualException,
  roomException, veteranMinimum }`
- `GET /salary-cap/teams` → per-team cap sheet incl. `taxOverage`, `firstApronOverage`,
  `secondApronOverage`, `availableMLE`, `availableBiannual`, `tradeExceptions[]`
- `GET /draft-picks` → array (~443) of `{ id, originalTeamId, originalTeamName, currentTeamId,
  currentTeamName, year, round, isProtected, protectionDetails, isSwap, isTradable }`

### Initial intent list (Phase 0, step 2)
| Intent | Kind | Example phrasings (keyword cues) |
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
confirmation card (Architecture #6). Trade-draft actions mutate only local state; `validate_trade`
is a POST but read-only in effect (pure check, no mutation upstream), so it runs without a card.

## Goal
A chatbot that can perform every action the UI can perform, and every UI action is automatically
translated into a readable chat log message. Two-way sync between UI and chat.

## Core Principle: Simplicity Model
No LLM / external AI API anywhere in the architecture. Natural language understanding is
deterministic and rule-based (intent matching + gazetteer entity lookup). Whenever there's
uncertainty (unrecognized intent, ambiguous entity, missing slot, unknown error) — the bot asks
for clarification, it never guesses.

## Product Constraints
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

---

## Stack Decision: Pure SPA, No Backend

**Resolved:** no backend server. The whole app is a client-side React SPA.

### Why no backend
A backend is only needed when at least one of these is true: (1) a secret must be hidden from the
client, (2) the external API blocks direct browser calls (CORS), (3) state must be shared live
between multiple users/devices, or (4) heavy server-side computation is required. None of these
apply here:
- No secrets — the bball-gm.com API is public, no key required, and there's no external LLM API to
  hide a key for.
- CORS is open (verified above) — the browser can call `bball-gm.com/api` directly, GET and POST alike.
- No multi-user/multi-device sync requirement — the "UI" and "chat widget" are two components in the
  **same page**, not two separate clients.
- NLU is lightweight (keyword matching + gazetteer lookup) — trivial for the browser to run.

This eliminates: a Node/Express server, SSE, session cookies, and any server-side session store —
none of them are needed when the UI and chat share one in-memory React state in one tab.

### Stack
- **React + TypeScript + Vite** — no Next.js (no SSR/routing needs), no backend framework.
- **State management**: React Context + `useReducer`. This single reducer plays the role of both the
  "Action Layer" (calls the bball-gm.com API directly) and the "Event Bus" (dispatching an action
  updates state, and every component listening to that context re-renders — this is what gives the
  two-way sync between the chat widget and the main UI, with no network push required).
- **Persistence across page refresh** (optional, if desired later): `sessionStorage`, no server session.
- **NLU**: a plain TypeScript module that runs in the browser; builds its gazetteer from `/players`
  and `/teams` responses at app load.

---

## Architecture

### 1. Shared Action Layer (client-side module)
The UI and the chat must **never** call the bball-gm.com API through separate code paths. Both call
into one shared TypeScript module — the `Action Layer` (e.g. `getTeams()`, `signPlayer()`,
`validateTrade()`, `addAssetToTrade()`) — that runs in the browser and calls bball-gm.com directly.

Why this matters:
- Prevents duplicated logic (validation, guardrails, error handling) that would drift apart over time
- Every action, regardless of source (UI click or chat command), dispatches one unified **domain
  event** (`PlayerSigned`, `TradeValidated`) into the shared React reducer
- Both consumers (main UI components + Chat Narrator component) read from the same React state —
  this is what gives the two-way sync, with no server round-trip involved

```
UI ──┐                                          ┌── bball-gm.com API (CORS-open)
     ├──▶  Action Layer (TS module, in-browser) ──┤
Chat ┘         │
                ▼
      React Context/reducer (state = Event Bus)
           │                    │
           ▼                    ▼
   Narrator (templates)   Main UI components
   → Chat feed              → live-updated GUI
```

- **bball-gm.com API Client**: one thin wrapper isolating all external API calls
- No dependency on any LLM/AI API at any stage

### 2. Natural Language → Structured API Calls (no LLM)
Rule-based intent matching + gazetteer entity lookup — as simple as possible, no ML/embeddings/training.

Pipeline:
1. **Intent matching** — a small fixed set of actions (`sign_player`, `start_trade`, `add_asset`,
   `validate_trade`, `show_team`, `show_players`...), each with a list of keywords/phrases. Simple
   keyword/regex matching, not embeddings.
2. **Entity extraction** — exact gazetteer built directly from `/players` and `/teams`. Exact lookup
   first; if no exact match, fuzzy match (Levenshtein) only to suggest candidates, never to auto-pick.
3. **Confidence gate**: if intent isn't recognized with certainty, or an entity isn't found / has
   multiple candidates — **never guess**. Respond with concrete clarification text (e.g. *"I couldn't
   confidently identify a player named 'Paul' — did you mean Jordan Poole or Chris Paul?"*).
4. Read actions execute immediately after a confident match. Write actions go through the guardrail
   (see Architecture #6) even when the match is confident.

**Explicit non-goals:**
- Multiple/conditional requests in one message are not supported (e.g. "sign X then show me the cap").
  Every message maps to exactly one intent.
- Semantically unclear phrasing is not expected to be resolved "magically" — the goal is that the user
  reaches the desired action within 1-2 messages (including one clarification round).
- Character-by-character (keystroke-level) live parsing while typing is explicitly out of scope —
  messages are processed whole, on send, not as they're typed.
- Given these non-goals, there's no meaningful structural ceiling beyond what rule-based + gazetteer +
  clarification achieves — what remains is ongoing keyword-list maintenance, not a fundamental limitation.

### 3. UI Actions → Chat Translation, and Read-Query Responses
Deterministic templates only (no LLM fallback needed). Applies to two kinds of content:
1. **Domain events** (write-action narration)
2. **Read-query responses** (`getTeams`, `getPlayers`, `getSalaryCap`, `getContractOptions`) — also go
   through a dedicated template per data type, never shown as raw JSON. E.g. `getSalaryCap()` →
   *"Season cap: $165M | Luxury tax line: $201M | First apron: $209M..."*

- Every domain event maps to a fixed template: *"Signed Jordan Poole to a 2yr/$30M contract with
  Washington."*
- Complex events (e.g. `TradeValidated` with multiple CBA violations) → a template that lists bullet
  points per violation code, not free prose.
- The same template registry also serves error translation (see Architecture #7).
- Actions coming from chat itself **also** get a narration line in the feed (not just UI actions) —
  since both flow through the same shared state, this makes the feed a complete activity log.
- **Chat widget header**: a small cosmetic label at the top of the `ChatWidget`, reading
  *"Roee's gambit's onboard task"* — purely decorative, no functional behavior.

### 4. Building a Trade — Multi-turn / Slot-filling
Every chat message adds/removes one asset — a whole trade is never parsed from a single message.

- `TradeDraft` object held in the React reducer state (in-memory, optionally mirrored to
  `sessionStorage` for refresh-survival): `{ id, sides: [{ teamId, playersOut, picksOut }, ...],
  status, lastValidation }`
- Small, separate actions: `startTradeDraft`, `addAssetToTrade`, `removeAssetFromTrade`,
  `getTradeDraftSummary`, `validateTrade`, `proposeTrade`
- The **same** `TradeDraft` state also drives the visual trade-building UI widget
- `validateTrade` is called incrementally/on-demand (direct call to `/trades/validate`) for live
  feedback (e.g. apron warnings) before commit
- If a required slot is missing → clarification text (e.g. "Which year? They have picks in 2026, 2027, 2029")

### 5. External Dependencies
No external AI API anywhere in the architecture — all NLU components run in-process in the browser,
no extra network calls, no extra secret keys, no per-call cost, no backend at all. The browser talks
**directly** to bball-gm.com (CORS-open, verified).

*(Future note: if rule-based coverage proves insufficient, a local-embedding classical NLU could be
considered as a middle step — still with no external AI provider dependency, and still runnable
client-side.)*

### 6. Guardrail for State-Changing Actions
Actions like `signPlayer` or `proposeTrade` don't execute immediately even when intent/entities are
confidently resolved, because free text can still express imprecise intent:

1. Every capability is flagged `requiresConfirmation`
2. When such an intent is recognized, the Action Layer does **not** run it immediately — it builds a
   pending-action card with the resolved real entities (real player name, real dollar amount from
   `/contract-options`)
3. Only an explicit, unambiguous confirmation (UI button, not free-text "yes") triggers execution
4. If state changed between the request and the confirmation (e.g. the player was signed elsewhere) —
   the action is cancelled and requires re-confirmation (re-fetch before executing)
5. Read actions execute immediately with no friction — this protection is reserved for
   expensive/irreversible actions

### 7. Translating API Errors to Friendly Language
- The API Client normalizes all errors into one shape: `{ code, message, details }`
- A dictionary of violation code → template for common scenarios (second apron, hard cap, salary
  matching %, no-trade clause)
- An **unrecognized** error code → a generic fallback showing the raw structured details, **not** a
  guessed phrasing — consistent with "never guess, always clarify"
- Always show the structured details alongside the friendly wording (expandable details)

---

## Key Decisions (all closed)

| # | Decision | Resolution |
|---|-----------|------------|
| 1 | External LLM/AI API | **No** — simplicity model, rule-based only |
| 2 | Where trade-validation logic lives | **Upstream only** — call `/trades/validate` on every change (debounced), no local CBA rule duplication |
| 3 | Narration approach | **Templates only** |
| 4 | Real-time transport | **N/A — no backend.** State lives in one React reducer shared by the UI and chat widget in the same tab; updates propagate via normal React re-render, no network push needed |
| 5 | Action granularity | **Small actions** (`addAssetToTrade` etc.), not one giant action |
| 6 | Confirmation UX | **Explicit UI card**, never free-text |
| 7 | Session/identity model for TradeDraft | **N/A — no backend session.** State lives in browser memory (React state), optionally mirrored to `sessionStorage` for refresh-survival. No cookies, no server |
| 8 | Handling unrecognized requests | **Clarification text, never a guess** — the overarching principle of this whole document |
| 9 | Backend vs. pure SPA | **Pure SPA, no backend** — verified CORS is fully open on bball-gm.com/api (all methods, all origins), so the browser can call it directly. No secrets, no multi-user sync requirement, no heavy compute — none of the reasons for a backend apply |
| 10 | State management library | **React Context + `useReducer`**, no external library (e.g. Zustand). At this project's scale (single tab, ~5-6 components, no high-frequency updates) the extra re-render cost of Context has no real performance impact, so there's no ROI on adding a dependency. Zustand's benefit (fine-grained subscriptions) only matters at a scale (many components, high update frequency) this project doesn't have — and it wouldn't undo the multi-user/multi-device limitation from decision #9 either, since both are client-only libraries |

---

## Known Challenges
1. ~~`/trades/validate` schema is unknown~~ — **resolved** by the Phase 0 spike (schema documented
   above). Bonus finding: violations/allowances are already human-readable strings, simplifying the
   error-template layer.
2. Keyword/phrasing coverage requires ongoing maintenance — collecting phrasings that fell into
   "clarification" and expanding the keyword list. No deep-learning generalization.
3. Entity-resolution edge cases — unofficial nicknames, typos, similar names — gazetteer+fuzzy covers a
   reasonable range, but some cases will always fall into "clarification" (by design, not a bug).
4. Guardrails vs. friction balance — too many confirmations makes chat cumbersome; too few risks
   unwanted signings/trades. This is a product decision, not just technical.
5. Multi-team trades (3+ teams) — the slot-filling/conversation flow and keyword list need to grow to
   handle this.
6. No multi-tab/multi-device sync (by design/non-goal) — if the user opens the site in two tabs, each
   tab has its own independent state. Not a requirement today; would require a backend if it becomes one.

**Non-goals:** multiple/conditional requests per message; automatic resolution of semantically unclear
phrasing without clarification; keystroke-level live parsing; multi-tab/multi-device state sync.

---

## Folder Structure

Flat structure organized by responsibility (not by feature) — appropriate at this project's size:

```
src/
  components/          # UI components (main site)
    ChatWidget.tsx
    Roster.tsx
    TradeBuilder.tsx
    SalaryCapView.tsx
  chat/                 # NLU + narration
    nlu.ts
    gazetteer.ts
    narrator.ts
    templates.ts
  actions/
    actionLayer.ts
  services/
    bballGmClient.ts
  state/
    appReducer.tsx
    types.ts
  types/
    domain.ts           # Player, Team, TradeDraft shared types
tests/
  # mirrors src/ structure, e.g. tests/chat/nlu.test.ts
```

## Documentation & Git Workflow
- **`notes.md`** stays the single living architecture/decision doc (this file). **`README.md`** is
  separate, and covers setup/run instructions only — the two are never merged.
- **Branching**: `main` + one branch per feature (e.g. `feature/nlu-intent-matching`), merged via PR.
- **Commit granularity**: commit after every small/medium change, not just at feature completion —
  the PR history should show a meaningful, readable number of commits, not one giant squashed commit.
- **Commit messages**: short, clear, **in English**, conventional-commit style prefixes (`feat:`,
  `fix:`, `docs:`, `refactor:`, `test:`).
- **CI**: simple build+test on push (e.g. GitHub Actions) — no deployment pipeline needed beyond
  static hosting; no need for anything heavier at this scale.

---

## Action Plan

Related docs: `README.md` (root, user-facing), `plan/TESTS.md` (test strategy), `plan/END_OF_SESSION.md`
(agent handoff — check this first if resuming after a break).

### Phase 0 — Discovery (blocking, do first)
1. ~~**Spike**: discover the real `/trades/validate` request/response/error schema~~ — **done**
   (see "Phase 0 Spike Results" above)
2. ~~Define the initial intent list and keyword set for each intent~~ — **done** (intent table in
   "Phase 0 Spike Results")

### Phase 1 — Setup
3. ~~Decide folder layout, documentation conventions, and git workflow~~ — **done** (see above)
4. Scaffold the project (Vite + React + TS), set up the folder structure above

### Phase 2 — Core Implementation
5. Implement the Action Layer + API client, then the reducer/state layer
6. Implement NLU (intent matching + gazetteer) and the narrator/template layer
7. Build the UI components and wire everything to the shared state

### Phase 3 — Testing
8. **Basic tests** written alongside implementation (happy-path per module — see `plan/TESTS.md`
   Phase A). **Deep/edge-case tests** are a separate later pass (possibly a different agent/session)
   — see `plan/TESTS.md` Phase B for the mandatory edge case list + per-module coverage checklist

### Phase 4 — Ship
9. Deploy to Vercel (static hosting, no serverless functions needed — pure SPA)
10. Write `README.md`: how to run locally, how it's hosted, an architecture overview, and a link
    to the live demo
