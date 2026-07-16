# End of session — 2026-07-16 (2nd update)

## Goal
Chatbot that operates the REAL bball-gm.com trade machine with visible two-way sync — see
`plan/notes.md` "2026-07-16 Pivot" section.

## Status
- Done: the **real-site pivot is implemented and committed** on `feature/trade-chatbot`:
  same-origin proxy (Vite dev proxy + `vercel.json`), site bridge with validated localStorage
  schemas (`src/services/siteBridge.ts`), commit-trade flow (confirmation-gated), sign flow
  writing the site's `signed-fas` key, effective league view (base + site overlay), site→chat
  narration poller, `SiteFrame` iframe + `TradeTray` overlay, replica panels removed.
- Tests: 83 offline tests green (`npm test`); live e2e (`npm run test:live`) walks load → roster
  → trade build → validate → **commit** against the real API and passed 2026-07-16.
- Not done: Vercel deploy (+ README demo link); Phase B deep-test pass (`plan/TESTS.md`).

## Key decisions (this session)
- Pivot approved after trade-off discussion: proxy+iframe over userscript/puppeteering/replica.
  Puppeteering rejected (unknown minified Radix DOM, untestable offline); overlay tray instead.
- Site's mutations are client-side localStorage (keys/schemas in notes.md pivot section) — this
  is WHY the proxy is required and why commits need an iframe reload (site reads only at boot).
- Bridge writes are validate-first/fail-loud; poller pauses on schema mismatch.
- `commit_trade` requires a passing `/trades/validate` and the confirmation card; commit cancels
  if the draft changed while the card was open (same stale-check pattern as signing).
- Node ≥22's broken experimental `localStorage` global shadows jsdom's in Vitest — tests/setup.ts
  installs an in-memory Storage; don't remove it.

## Human guidance given
- "I want the app to be a chat in addition to the real bball website — not mocking the website."
- Live visible change per chat message is important (drove the TradeTray overlay decision).
- Replica panels: remove. Sync: both directions.
- User may request an integration contract from the site team (`storage` listener / postMessage);
  bridge is written to upgrade cleanly if it lands.

## Open questions
- Whether the site team will provide a frontend spec / integration contract (would replace the
  reverse-engineered schemas with a real contract and remove the reload).

## Continue from here
- Branch: `feature/trade-chatbot` (15 commits, not pushed, no PR yet).
- Commands: `npm run dev` → open `http://localhost:5173/app/` (root serves the proxied real
  site); `npm test`; `npm run test:live`; `npm run build` (outputs `dist/app`).
- Next: deploy to Vercel (config ready in `vercel.json`), add demo link to README, then the
  Phase B deep-test pass per `plan/TESTS.md`.

## Do not regress
- No LLM / external AI API; never guess — clarify; templates-only narration (no raw JSON)
- No backend CODE (the proxy is static rewrite config only — that stays within decision #9)
- Confirmation-card guardrail for sign AND commit; never free-text "yes"
- Site bridge must never write over a stored value that fails schema validation
- Live tests never in the default suite (`npm test` stays offline/deterministic)
