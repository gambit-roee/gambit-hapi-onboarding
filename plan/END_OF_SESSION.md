# End of session — 2026-07-16

## Goal
Build a two-way chatbot for the Basketball GM trade machine (bball-gm.com) — see `../human plan.md`.

## Status
- Done: **Phases 1–3 complete.** Full implementation committed on `feature/trade-chatbot`:
  domain types, API client (normalized errors), shared state (reducer + context), narrator/templates,
  action layer, NLU + gazetteer, chat controller, and the whole UI (Roster, TradeBuilder,
  SalaryCapView, ChatWidget with the confirmation card).
- Tests: Phase A basic tests done — 63 tests across 7 files (MSW-mocked, `npm test`), plus an
  **opt-in live e2e suite** (`npm run test:live`) that drives a real chat session against the live
  API — passing as of 2026-07-16. `npm run build` (tsc + vite) is green.
- Not done: Phase 4 (deploy to Vercel + README live-demo link) and the Phase B deep/edge-case
  test pass (`plan/TESTS.md`).

## Key decisions (this session)
- Chat controller (`src/chat/controller.ts`) is the single glue layer: NLU parse → shared Action
  Layer or a concrete clarification message. All clarification phrasing lives there.
- Live suite uses a separate config (`vitest.live.config.ts`, files named `*.livetest.ts`) so it can
  never leak into the default deterministic run — per `plan/TESTS.md`.
- "show players" (no filter) deliberately answers with a hint (ask per-team roster / free agents)
  instead of dumping ~506 lines into the feed.
- UI "Add to trade" buttons appear on roster rows only when the viewed team is a side of the active
  trade — same shared action the chat uses.

## Human guidance given
- (carried over) "As simple as possible"; API is the only rules engine; commit small and often;
  Vercel hosting; basic tests now, deep tests later.
- This session: proceed in order — commit NLU/gazetteer, backfill Phase A tests, build the UI.

## Open questions
None new. Phase B testing and deployment are known next steps, not open questions.

## Continue from here
- Branch: `feature/trade-chatbot` (9 commits ahead of main's scaffold history, not pushed).
- Commands: `npm run dev` (app), `npm test` (default suite), `npm run test:live` (live e2e),
  `npm run build`.
- Next: Phase 4 — deploy to Vercel, finish `README.md` (run/host/architecture + demo link);
  then the Phase B deep-test pass per `plan/TESTS.md`.
- Demo URL: none yet — not deployed.

## Do not regress
- No LLM / external AI API anywhere in the architecture
- Never guess — always ask for clarification on ambiguity
- No backend — confirmed unnecessary (see `plan/notes.md` decision #9); don't reintroduce one without
  a new explicit reason
- Templates-only narration — raw JSON must never reach the user
- Confirmation-card guardrail before any state-changing action executes, never free-text "yes"
- Live tests never run in the default suite (`npm test` must stay deterministic/offline)
