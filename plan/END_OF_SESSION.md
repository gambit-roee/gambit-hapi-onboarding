# End of session — 2026-07-16 (6th update: conversational trade context SHIPPED)

## This update (user feedback round; e2e-verified)
- **Trade context**: bare "trade" opens the real trade machine and enters a chat trade context
  (`chatFocus`); bare names then mean trade assets — "poole and jokic" starts/extends the trade
  (teams inferred by ownership, atomic propose or per-asset add); clear/commit exits the
  context, after which a bare "jordan poole" shows player info again. Outside a trade, bare
  multi-names / two teams only OFFER the corresponding action via the "did you mean → yes" flow.
- Propose-trade resolution extracted into a shared core (behavior-neutral refactor, own commit).
- 151 offline tests green; both e2e specs passing 2026-07-16 (incl. the new context flow).
- Details: `plan/notes.md` "Same-day follow-up 3".

---

# Earlier — 2026-07-16 (5th update: view sync + intuitive names SHIPPED)

## This update (user feedback round, both verified by passing e2e)
- **View sync**: every chat read query now drives the real site's GUI (team card expand, player
  popup, Free Agents filter, salary-cap page, "show the trade" re-projection). Mid-draft views
  navigate away with a note; the builder rebuilds on the next trade action.
- **Intuitive names**: "trade poole for george"-style partial names resolve when unique; when
  every failing phrase has one clear candidate the chat offers ONE corrected sentence,
  acceptable by replying "yes" (`pendingSuggestion` state).
- New driver readiness gate (`readyTimeoutMs`, 20s) — first iframe load can exceed step budgets.
- 133 offline tests green; BOTH e2e specs (`oneShotTrade`, `viewSync`) passing 2026-07-16.
- Details: `plan/notes.md` "Same-day follow-up" sections.

---

# Earlier — 2026-07-16 (4th update: one-shot NL → real-builder pivot SHIPPED)

## Goal
Chatbot that operates the REAL bball-gm.com trade machine. This session's pivot: one
natural-language sentence fills the real site's trade builder (teams, players, picks, routing)
and the GUI updates live. Plan: `plan/PIVOT_STEERING_PLAN.md` (all phases ✅). Architecture doc of
record: `plan/notes.md` (see the two new dated 2026-07-16 sections at the top).

## Status — DONE this session
- **The pivot is fully implemented and verified end-to-end**: `propose_trade` grammar →
  all-or-nothing resolution + fact-based routing → atomic `TRADE_PROPOSED` + auto-validate →
  `useSiteBuilderSync` replays the draft into the REAL builder via `siteDriver` synthetic clicks
  → confirm card → the site's own "Keep Trade" (no reload) with a narrated localStorage fallback.
- 114 offline tests green (`npm test`), including driver tests against a jsdom FakeSite.
- **`npm run test:e2e` (new, opt-in Playwright) PASSED against the live site** — the only
  automated proof of the DOM layer. Boundary documented in `plan/TESTS.md`.
- Latent poller bug fixed en route: writes now refresh the subscriber's diff baseline
  (`acknowledgeExternalWrite`), so our own commits are never re-narrated later.
- TradeTray shrunk to a status chip (validation verdict + sync state); the real builder is now
  the draft's visible face.

## Not done / next
- Vercel deploy + README demo link (config ready in `vercel.json`).
- Phase B deep-test pass per `plan/TESTS.md` (edge cases 1–8 mostly have coverage now, but no
  dedicated adversarial pass has been run).
- Branch `feature/trade-chatbot` not pushed, no PR yet.

## Key decisions (user-approved this session)
- Target GUI = the REAL site's builder via same-origin DOM automation (supersedes the earlier
  "puppeteering rejected" call — that predated the proxy; Phase 0 spike proved plain `.click()`
  drives everything, no Radix in the flow).
- Parsing stays rule-based (no LLM); two-team trades only; both flows kept (one-shot + multi-turn).
- Verification via opt-in Playwright e2e; never in the default suite.

## Fragile spots / do not regress
- `siteDriver.ts` `ANCHOR` block = every text/structure anchor into the site's DOM. When the site
  redeploys and e2e breaks, fix it THERE, guided by "hard-won real-DOM facts" in `plan/notes.md`
  (document-swap click race → `clickUntil`; panel anchor = minimal `"Total: $"` container, NOT the
  hint text, which disappears once a panel has assets; "Trading Out" is CSS-uppercased).
- Chat draft is the single source of truth; builder replays are idempotent full resets
  (last-writer-wins over manual builder clicks — documented, intentional).
- Driver failures: fail-loud chat line + `siteSync:'failed'`; NEVER roll back chat state; commit
  can never become impossible (localStorage fallback stays).
- All previous do-not-regress rules hold (no LLM; clarify, never guess; templates only;
  confirmation cards; schema-validated bridge writes; live/e2e never in default `npm test`).

## Commands
`npm run dev` → http://localhost:5173/app/ · `npm test` · `npm run test:live` ·
`npm run test:e2e` (starts its own dev server; or `E2E_BASE_URL=http://localhost:<port>` to reuse)
