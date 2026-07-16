# End of session — 2026-07-16 (3rd update: one-shot NL → real-builder pivot approved)

## Goal
Chatbot that operates the REAL bball-gm.com trade machine with visible two-way sync — see
`plan/notes.md` "2026-07-16 Pivot" section. **NEW this update:** an approved follow-on pivot —
one natural-language sentence fills the real site's trade builder (teams, players, picks,
routing) and the GUI updates live. Full execution plan: `plan/PIVOT_STEERING_PLAN.md`.

## Status
- Done previously: real-site pivot implemented and committed on `feature/trade-chatbot`:
  same-origin proxy (Vite dev proxy + `vercel.json`), site bridge with validated localStorage
  schemas (`src/services/siteBridge.ts`), commit-trade flow (confirmation-gated), sign flow,
  effective league view, site→chat narration poller, `SiteFrame` iframe + `TradeTray` overlay.
  83 offline tests green; live e2e passed 2026-07-16.
- Done this update: **pivot discussion + plan approved and documented**
  (`plan/PIVOT_STEERING_PLAN.md`). New site-bundle spike (bundle `index-f37uXJQJ.js`) found the
  builder is drivable: clickable roster rows, Radix team selects, site auto-validates, and its
  own "Keep Trade" button commits with NO reload — this supersedes the earlier
  "DOM puppeteering rejected" call (which predated the same-origin proxy).
- Not done: Phases 0–6 of the steering plan (spike → grammar → controller → driver → sync →
  native commit → Playwright e2e); Vercel deploy + README demo link; Phase B deep-test pass.

## Key decisions (this update — all user-approved)
- **Target GUI = the real site's trade builder** in the iframe, driven by same-origin DOM
  automation. Our replica/overlay is NOT the product surface anymore (TradeTray shrinks to a
  status chip once the driver works).
- **Parsing stays rule-based — no LLM** (core principle unchanged). New `propose_trade` intent
  parses a full trade from one sentence; all-or-nothing resolution (any ambiguity → one
  clarification message, nothing applied).
- **Two-team trades only** for now (the site itself supports 2–4 with per-asset routing;
  destinations auto-assign when exactly 2 teams are selected).
- **Both flows kept:** one-shot sentence AND the existing multi-turn start/add/remove flow;
  every draft mutation replays into the real builder (idempotent reset + rebuild projection;
  chat draft is the single source of truth; last-writer-wins over manual builder clicks).
- **Commit goes native:** confirm card now clicks the site's own "Keep Trade" (no iframe
  reload); the schema-validated localStorage write is kept as automatic fallback. New
  `acknowledgeExternalWrite()` keeps the poller from double-narrating our own commit.
- **Verification = opt-in Playwright e2e** (`npm run test:e2e`, never in the default suite) —
  jsdom cannot exercise the Radix/DOM layer; this boundary is documented rather than papered over.

## Human guidance given (this update)
- "The output that I want: user describes a trade in natural language → trade-builder state
  fills in automatically (teams, players, picks, routing) → GUI updates."
- Chose real-site builder over replica; rule-based over LLM; two-team scope; keep multi-turn.
- Asked for this documentation: a steering-plan file + this end-of-session update.

## Open questions
- Phase 0 spike outcome: can synthetic pointer/keyboard events drive the site's Radix Selects?
  (Kill-switch defined in the steering plan if not: overlay-only projection, Phases 1–2 +
  commit change still ship.)
- Whether the site team will provide a frontend spec / integration contract (would replace
  reverse-engineered schemas and text anchors with a real contract).

## Continue from here
- Branch: `feature/trade-chatbot`. Commands: `npm run dev` → `http://localhost:5173/app/`;
  `npm test`; `npm run test:live`; `npm run build`.
- Next action: **Phase 0 browser spike** per `plan/PIVOT_STEERING_PLAN.md`, then Phases 1–6 in
  order. Phase statuses are tracked in the steering plan's Status section.

## Do not regress
- No LLM / external AI API; never guess — clarify; templates-only narration (no raw JSON)
- No backend CODE (proxy is static rewrite config only)
- Confirmation-card guardrail for sign AND commit; never free-text "yes"
- Site bridge must never write over a stored value that fails schema validation
- Live/e2e tests never in the default suite (`npm test` stays offline/deterministic)
- Driver failures must be fail-loud and never roll back or mutate chat state
