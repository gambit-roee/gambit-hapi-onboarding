# QA Plan

> Unified from the living test-strategy doc at `plan/TESTS.md` (kept there for reference) plus a
> manual/browser-agent verification checklist for the deployed demo.

## Automated testing strategy

Two-phase strategy:
- **Phase A — Basic tests**: written as part of this build, alongside implementation. Covers the
  happy path / core contract of each module. Not exhaustive.
- **Phase B — Deep tests**: a dedicated later pass (may be a separate agent/session) that specifically
  targets the mandatory edge cases below and tries to break things.

### Phase A — Basic Tests (write during implementation, per module)
- `chat/nlu.ts` — a recognized phrase maps to the correct intent
- `chat/gazetteer.ts` — an exact player/team name returns the correct entity
- `actions/actionLayer.ts` — a read action executes and returns data; a write action produces a
  pending-confirmation card instead of executing immediately
- `state/appReducer.tsx` — dispatching an action produces the expected state transition
- `chat/narrator.ts` / `chat/templates.ts` — a known domain event renders its expected template string
- `services/bballGmClient.ts` — a successful API call returns correctly parsed data

### Phase B — Deep Tests / Required Edge Cases (mandatory, from Product Constraints in `docs/ai-plan.md`)
Every one of these must have at least one passing test before testing is considered done:
1. **Entity not found** — user references a player/team name with no gazetteer match
2. **Ambiguous entity** — multiple candidate matches (e.g. "Paul" → Jordan Poole vs. Chris Paul) →
   must return clarification, never auto-pick
3. **State changed between request and confirmation** — e.g. a player was signed elsewhere while a
   pending confirmation card was open → action must be cancelled, requiring re-confirmation
4. **Unexpected/unrecognized API error code** — must fall back to showing raw structured details, not
   a guessed friendly phrasing
5. **Missing slot in trade-building flow** — must produce concrete clarification text (e.g. asking
   which draft year), not a guess
6. **Guardrail never bypassed** — write actions (`signPlayer`, `proposeTrade`, etc.) must never execute
   without an explicit UI confirmation click, even with typed "yes"/free text
7. **Two-way sync** — an action dispatched from chat must produce a UI update, and an action performed
   in the UI must produce a chat narration line (both directions, not just one)
8. **No raw JSON ever shown to the user** — for both write-action narration and read-query responses
   (`getTeams`, `getSalaryCap`, `getContractOptions`, etc.)

### Stack
Vitest (matches Vite) + React Testing Library for components + MSW to mock the bball-gm.com API so the
default suite is deterministic and doesn't depend on the live network. A separate, opt-in "live" suite
against the real API, plus an opt-in Playwright suite against the real browser/real site, cover what
the mocked suite structurally cannot.

### DOM-automation layer (siteDriver) — the honest verification boundary
The one-shot NL → real-builder pivot added a layer that jsdom fundamentally CANNOT verify: whether the
REAL site's trade builder responds to the driver's synthetic clicks. The suites split as follows:

- `npm test` (default, offline, deterministic) — includes `tests/services/siteDriver.test.ts`,
  which runs the driver against `tests/helpers/fakeSite.ts`: a jsdom stand-in implementing the
  interaction contract recorded in `plan/notes.md` (landing buttons → slot dropdown → row toggles
  → Keep Trade). This proves sequencing, per-step verification, latest-wins queueing, and
  fail-loud cleanup — it does NOT prove the real site obeys the contract.
- `npm run test:live` (opt-in, jsdom + real API) — real network + real localStorage schemas; the
  commit leg exercises the localStorage FALLBACK path (jsdom has no iframe to drive).
- `npm run test:e2e` (opt-in, Playwright, real browser) — the ONLY automated proof of the real
  contract: types a full trade sentence into the app, asserts the real builder fills itself in,
  the site validates, and (when the CBA engine approves) the confirm card commits via the site's
  own "Keep Trade" with no reload and no fallback notice. Never part of `npm test` or CI defaults.
  Anchors drift when the site redeploys → fix them in `siteDriver.ts`'s `ANCHOR` block. This is
  also the "automated browser-agent test" referenced below — it drives a real Chromium instance
  exactly the way a manual browser-agent QA pass would.

## Manual QA checklist (deployed demo)

Run against the live demo — `https://gambit-onboarding-task.vercel.app/app/` — either by hand or
with a browser-agent tool (e.g. Claude in Chrome) driving the same steps.

1. **Load & split view** — open `/app/`: chat sidebar loads, and the real bball-gm.com site renders
   in the main area (iframe), showing live standings — not a blank page or an error banner.
2. **Read query updates the real GUI** — type `who is jordan poole`: the chat replies with his info
   AND his player card pops open on the real site's `/players` page.
3. **Opening the trade machine** — type `trade`: the chat confirms a trade is starting, and the real
   site navigates to/opens its trade builder.
4. **Adding assets by name** — type two player names (e.g. `robinson and grimes`): both teams get
   selected in the real builder and both players get clicked into the trade — visible directly on
   the site, not just in the chat.
5. **Live validation surfaces in both places** — after assets are added, the site's own
   "Trade Valid"/"Trade Invalid" banner appears, and the chat reports the same verdict in plain
   language (not raw JSON).
6. **Ambiguous name → clarification, never a guess** — type a name with multiple candidates (e.g.
   `paul`): the bot must ask which player, never silently pick one.
7. **Unknown name → clarification** — type a name not in the league: the bot must say it can't find
   it, never silently ignore or guess.
8. **Guardrail on commit** — type `commit the trade`: a confirmation card must appear; typing "yes" as
   plain text must NOT commit anything — only clicking the card's explicit confirm button does.
9. **Native commit** — click the confirmation card's confirm button: the real site's own "Keep Trade"
   fires, rosters update live on the site with no page reload, and the chat narrates the commit.
10. **Site → chat narration (reverse direction)** — perform an action by clicking directly in the real
    site's UI (e.g. sign a free agent there): the chat feed must narrate that change without the user
    typing anything.
11. **No raw JSON anywhere** — across all of the above, every chat message is readable prose/bullets,
    never a raw JSON blob.
12. **Root vs `/app/`** — confirm `https://gambit-onboarding-task.vercel.app/` (no `/app/`) shows the
    real site alone with no chat (by design — same-origin proxy for localStorage access), while
    `/app/` shows the chat + site together.
