# End of session — 2026-07-16 (consolidated: the conversational real-site pivot SHIPPED)

## Goal of this session
Pivot the chatbot from "chat next to the site" to **the chat operating the REAL bball-gm.com
GUI**: a user describes what they want in natural language and watches the actual site do it.
Steering plan: `plan/PIVOT_STEERING_PLAN.md` (all phases ✅). Architecture doc of record:
`plan/notes.md` (2026-07-16 sections at the top, newest first).

## What shipped (all e2e-verified against the live site)

1. **One-shot NL trades → the real builder** — "trade X and a 2027 first to Boston for Y"
   parses (rule-based grammar), resolves all-or-nothing with fact-based routing, builds the
   draft atomically (`TRADE_PROPOSED`) + auto-validates, and `useSiteBuilderSync` replays it
   into the real site's trade builder via `siteDriver` synthetic clicks. Commit = the
   confirmation card clicking the site's own "Keep Trade" (live update, NO reload), with a
   narrated schema-validated localStorage fallback so committing can never break.
2. **View sync** — every read query drives the GUI: "boston roster" expands the Celtics card
   on /teams, "who is jordan poole" opens his popup on /players, "show free agents" applies
   the site's filter, "salary cap" opens that page, "show the trade" re-projects the draft.
3. **Intuitive names** — partial names resolve when unique ("trade poole for george"); any
   failure where every phrase has one clear candidate produces ONE corrected sentence offer,
   accepted by replying "yes" (`pendingSuggestion`). Never applied without that yes.
4. **Conversational trade context** — bare "trade" opens the trade machine and sets
   `chatFocus:'trade'`; bare names then mean trade assets ("poole and jokic" starts/extends
   the trade, teams inferred by ownership); clear/commit exits the context, after which a bare
   "jordan poole" is a view request again. Outside the context, bare multi-names or two team
   names only OFFER the action via the did-you-mean flow.

State of proof: **151 offline tests** (`npm test`, deterministic, incl. driver tests against a
jsdom FakeSite implementing the recorded site contract) + **2 opt-in Playwright e2e specs**
(`oneShotTrade`, `viewSync` — the ONLY automated proof of the real-DOM layer) all passing
2026-07-16. Boundary documented in `plan/TESTS.md`.

## Key decisions (user-approved)
- Target GUI = the REAL site's builder via same-origin DOM automation — supersedes the old
  "puppeteering rejected" call (it predated the proxy; the Phase 0 spike proved plain
  `.click()` drives everything, no Radix in the flow).
- Parsing stays rule-based — NO LLM (core principle). Two-team trades only.
- All flows coexist: one-shot sentence, multi-turn start/add, context-aware bare names.
- Views always win over the builder view mid-draft (builder rebuilds on the next trade
  action); chat draft is the single source of truth, last-writer-wins over manual clicks.
- Verification = opt-in Playwright (`npm run test:e2e`), never in the default suite.

## Architecture pointers (where things live)
- `src/chat/nlu.ts` — intents incl. `propose_trade` grammar, `open_trade` (all-filler-tokens
  rule), `entity_mention` (final fallback; short-phrase gates keep prose as `unknown`).
- `src/chat/controller.ts` — context rule (`chatFocus:'trade' || draft`), shared resolution
  core (`ResolutionReport` → `resolveNamedTeams`/`resolveAssetPhrases`/`inferTeamPair`/
  `resolvePickAssets`/`buildSidesAndSummary`/`dispatchProposal`/`reportOrSuggest`), the
  did-you-mean interception, `handleEntityMention` matrix.
- `src/services/siteDriver.ts` — ALL real-DOM automation: `ANCHOR` block (single place to fix
  on site redeploys), `clickUntil` (navigation-proof clicks), panel detection, view
  navigation, `awaitSiteReady` (20s first-load gate), latest-wins replay chain, `DriverError`.
- `src/state/useSiteBuilderSync.ts` — draft → builder projection (debounced, fail-loud).
- `src/services/siteBridge.ts` — localStorage schemas, poller + `acknowledgeExternalWrite`
  (fixed latent double-narration bug: writes now refresh the diff baseline too).

## Fragile spots
- The site can redeploy new markup: e2e breaks → fix `ANCHOR` in `siteDriver.ts`, guided by
  "hard-won real-DOM facts" in `plan/notes.md` (document-swap click race → `clickUntil`;
  panel anchor = minimal `"Total: $"` container, NOT the hint text; "Trading Out" is
  CSS-uppercased; first load can exceed 8s → readiness gate).
- Driver failures are fail-loud (`siteSync:'failed'` + chat error line) and NEVER roll back
  chat state; commit always has the localStorage fallback.

## Do not regress
- No LLM / external AI API; never guess — everything applied is uniquely resolved; corrections
  only via the "did you mean → yes" flow; commits/signings only via the confirmation card.
- Templates-only narration (no raw JSON). No backend code (proxy = static rewrites).
- Bridge never writes over schema-invalid stored values. Live/e2e never in default `npm test`.

## Not done / next
- Vercel deploy + README demo link (`vercel.json` ready).
- Phase B adversarial deep-test pass per `plan/TESTS.md` (much is covered incidentally now).
- Branch `feature/trade-chatbot` not pushed; no PR yet (~25 commits).

## Commands
`npm run dev` → http://localhost:5173/app/ (or next free port; root serves the proxied site) ·
`npm test` · `npm run test:live` · `npm run test:e2e` (starts its own dev server, or reuse one
via `E2E_BASE_URL=http://localhost:<port>`)
