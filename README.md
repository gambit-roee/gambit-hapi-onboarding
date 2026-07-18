# Trade Machine Chatbot

A chatbot that operates the **real** [bball-gm.com](https://bball-gm.com) NBA trade machine. The
actual site renders in the page; a chat sidebar drives it — describe a whole trade in one
sentence and watch the site's own trade builder fill itself in, validate it against the real CBA
engine, sign free agents, commit trades — and everything you do on the site itself gets narrated
back into the chat feed. Full architecture and decisions: [`plan/notes.md`](./plan/notes.md) (the
unified, approved plan is [`docs/ai-plan.md`](./docs/ai-plan.md)).

```
you:  jordan poole                → his player card pops up on the real site
you:  trade                       → the trade machine opens (you're now "trading")
you:  robinson and grimes         → the builder selects both teams and clicks both players in
      → the site shows its own Trade Valid/Invalid verdict; the chat reports the CBA result
you:  commit the trade            (confirmation card → the site's own "Keep Trade" button)
```
One-sentence trades ("trade Mitchell Robinson to the Lakers for Quentin Grimes") and the
step-by-step flow ("start a trade between…", "add …") work too — bare names simply follow the
conversation: views outside a trade, assets inside one.

## Running Locally
```
npm install
npm run dev
```
Then open `http://localhost:5173/app/` (note the `/app/` path — the origin root serves the real
site through the dev proxy).

## How it works (the one-origin trick)
The site's user-visible mutations (committed trades, signings, waives) live in **its browser
localStorage**, not on a server. localStorage is origin-scoped, so we serve the real site through
our own origin — Vite's dev proxy locally, [Vercel rewrites](./vercel.json) in production; still
zero backend code. Then:

- The site runs in an iframe sharing our localStorage **and our DOM access**.
- **Chat → site (drafts)**: every change to the chat's trade draft is replayed into the real
  site's own trade builder by `src/services/siteDriver.ts` — synthetic clicks on the site's team
  selectors and roster rows, verified step by step, fail-loud on any drift. The site itself
  auto-validates what gets clicked in.
- **Chat → site (commits)**: confirming the commit card clicks the site's own "Keep Trade"
  button — the site updates live, no reload. If its DOM has drifted, the chat falls back to
  writing the site's (versioned) localStorage schemas and reloading, and says so. Every stored
  write validates the existing shape first rather than corrupting the site's data.
- **Chat → site (views)**: read queries navigate the real site too — "Boston roster" opens the
  Teams page with the Celtics card expanded, "who is Jordan Poole" opens his player card on the
  Players page, "show free agents" applies the site's own filter, "salary cap" opens that page,
  and "show the trade" projects the draft back into the builder.
- **Site → chat**: a poller diffs the site's localStorage and narrates actions you perform in the
  real UI into the chat feed (and stays quiet about writes the chat itself caused).
- A slim status chip floats over the site showing the validation verdict and whether the builder
  projection is in sync. The chat draft is the source of truth; chat replays win over manual
  builder clicks.

If the site ever ships a `storage`-event listener or postMessage API, the same bridge upgrades
further — see `src/services/siteBridge.ts`.

## Architecture Overview
- **React + TypeScript + Vite**, no backend (the "proxy" is static rewrite config)
- **State**: one React Context + `useReducer` shared by the chat, the trade tray, and the site
  bridge
- **NLU**: rule-based (keyword matching + a gazetteer of real player/team names built from the API
  at load time) — no LLM, no external AI API; anything ambiguous becomes a clarification question,
  never a guess. Full-trade sentences parse in one shot ("trade X and a 2027 first to Boston for
  Y"), all-or-nothing: if any name fails to resolve, nothing is applied and one message lists
  every problem. The incremental flow (start/add/remove) still works alongside it
- **Guardrails**: state-changing actions (sign, commit trade) always go through an explicit
  confirmation card — never free-text "yes" — and re-check state at confirm time
- Full details, all decisions, and rationale: see [`plan/notes.md`](./plan/notes.md)

## Testing
```
npm test           # offline suite (MSW-mocked API, in-memory localStorage) — deterministic
npm run test:live  # opt-in live end-to-end session against the real bball-gm.com API (jsdom)
npm run test:e2e   # opt-in Playwright e2e: real browser, real site — the only automated proof
                   # of the DOM-automation layer (see plan/TESTS.md for the boundary)
```

## Demo
Live at [gambit-onboarding-task.vercel.app/app/](https://gambit-onboarding-task.vercel.app/app/) —
the chat UI; the site it drives is proxied at the same origin's root
([gambit-onboarding-task.vercel.app/](https://gambit-onboarding-task.vercel.app/)).

## Docs
| Doc | Purpose |
|---|---|
| [`docs/human-plan.md`](./docs/human-plan.md) | Goal, scope, UX principles — written before heavy AI execution |
| [`docs/ai-plan.md`](./docs/ai-plan.md) | The approved implementation plan (stack, files, risks, test approach) |
| [`docs/end-of-session.md`](./docs/end-of-session.md) | Handoff snapshot of the working session |
| [`docs/qa-plan.md`](./docs/qa-plan.md) | Automated test strategy + a manual/browser-agent verification checklist |

`plan/` holds the living, dated implementation log (`notes.md`, `PIVOT_STEERING_PLAN.md`,
`TESTS.md`, `END_OF_SESSION.md`) that the `docs/` files above were unified/copied from — kept for
the full day-by-day discovery trail.
