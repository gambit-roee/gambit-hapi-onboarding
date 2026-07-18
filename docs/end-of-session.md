# End of session — 2026-07-17 (consolidated: the conversational real-site pivot SHIPPED, incl. round 2)

> This is a copy of the living handoff doc kept at `plan/END_OF_SESSION.md` (updated after every
> notable commit). Check the `plan/` copy for the most current version if this one looks stale.

## Goal of this session
Pivot the chatbot from "chat next to the site" to **the chat operating the REAL bball-gm.com
GUI**: a user describes what they want in natural language and watches the actual site do it.
Steering plan: `plan/PIVOT_STEERING_PLAN.md` (all phases ✅). Architecture doc of record:
`plan/notes.md` (2026-07-16 sections at the top, newest first); unified/approved version in
`docs/ai-plan.md`.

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
5. **Trade context round 2 (2026-07-17)** — closed four gaps from the follow-up above:
   a bare player name in trade context now ASKS "trade or info?" instead of guessing or
   silently adding (seeds side A and drives the site to select it while waiting for the
   answer); naming two players foreign to the current draft clears and rebuilds instead of
   just adding to it; every add/remove — including picks, previously unwired for removal —
   re-validates immediately instead of going stale; `lastMentionedPlayer`/`lastAddedAsset`
   enable pronoun refs ("remove him"), plain undo, and one-message corrections ("no, I meant
   X") — all falling back to an explicit ask rather than guessing when ambiguous.

State of proof: **175 offline tests** (`npm test`, deterministic, incl. driver tests against a
jsdom FakeSite implementing the recorded site contract, and `tests/chat/tradeFluency.test.ts` —
a harness threading the real reducer across multi-turn conversations with a mocked
`/trades/validate` salary rule, proving displayed validation always matches what was actually
sent to the site) + **2 opt-in Playwright e2e specs** (`oneShotTrade`, `viewSync` — the ONLY
automated proof of the real-DOM layer) all passing 2026-07-17. Boundary documented in
`docs/qa-plan.md` (unified from `plan/TESTS.md`).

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
- Phase B adversarial deep-test pass per `docs/qa-plan.md` (much is covered incidentally now).
- Branch `feature/trade-chatbot` not pushed; no PR yet (~30 commits).

## Deployed (2026-07-18)
Live on Vercel (project `brachar-1397s-projects/gambit-onboarding-task`): chat app at
`/app/`, real site proxied at root — see README Demo section. Gotcha hit and fixed: a stale
top-level `dist/index.html` from before the `/app` + `outDir:'dist/app'` pivot was shadowing
the root rewrite (Vercel's static files win over `vercel.json` rewrites) — always `rm -rf dist`
before a deploy build if `outDir` nests under `dist/`.

## Commands
`npm run dev` → http://localhost:5173/app/ (or next free port; root serves the proxied site) ·
`npm test` · `npm run test:live` · `npm run test:e2e` (starts its own dev server, or reuse one
via `E2E_BASE_URL=http://localhost:<port>`)
