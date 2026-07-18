# Plan Summary — In Plain Language

> This file is a plain-language summary of what was actually asked for during this session. The
> working document (full architecture, technical decisions, action plan) is `docs/ai-plan.md`
> (unified from `plan/notes.md` + `plan/PIVOT_STEERING_PLAN.md`). This file doesn't replace it —
> it's a simple recap: the main goal, what matters, what doesn't.

## Main Goal
A two-way chatbot for the Basketball GM trade machine app (bball-gm.com):
- Anything you can do in the UI, you can also do by chatting
- Anything that happens (in the UI or via chat) gets turned into a readable chat message
- Full two-way sync: the UI and the chat are not separate — they show the same live state

## What Matters

### Core principles
- **Simplicity first** — no LLM, no AI API, anywhere
- **Never guess** — if something is unclear (unknown request, ambiguous player/team name, missing
  info, weird error) — the bot always asks instead of guessing
- Understanding what the user types must be **simple and predictable** (keyword matching + a known
  list of players/teams), not machine learning

### Architecture
- **One shared layer for actions** — the UI and the chat call the exact same code, never duplicated logic
- **Only pre-written templates for responses** — raw JSON is **never** shown to the user, whether it's
  a write action or just a data lookup (teams, salary cap, etc.)
- **Confirmation step for anything that changes data** (signing a player, proposing a trade) — never
  happens automatically, even if the bot understood correctly; needs an explicit click, not a typed "yes"
- **Small actions, not one big one** — e.g. "add player to trade" is its own separate action
- **Trade rules come only from the real API** — never re-implement the league's rules locally

### User experience
- Feel natural and simple — no unnecessary visual effects
- Concrete picture: user opens the site, a small chat box pops up, they type in it while watching the
  site update live in the background

### Tech stack
- **React** — because the app is fundamentally about tracking state
- **As simple as possible** — after actually checking, it turned out **no backend server is needed at
  all**; everything runs in the browser
- Login/session — kept as simple as possible (originally considered a cookie; became unnecessary once
  the backend was dropped)

### Quality & process
- **Strong focus on testing and edge cases** (player not found, data changed between request and
  confirmation, unexpected errors) — not just the easy/happy path
- **One single place for documentation** — no scattered plan files; `plan/notes.md` is the living
  implementation log, `docs/ai-plan.md` is the approved plan
- **Git**: commit after every small/medium change, short clear messages **in English**, expect to see
  a good number of commits in the PR — not one giant commit at the end

## What Doesn't Matter (explicitly out of scope)
- **No handling multiple requests in one message** — one message = one action
- **No "magic" understanding of unclear phrasing** — the goal is getting to the right action within
  1-2 messages (including one clarifying question), not understanding every possible way of phrasing something
- **No live typing analysis** — messages are only processed once sent, not while typing
- **No syncing across browser tabs or devices** — single tab, single user, no login. Opening the site
  in two tabs won't sync between them (an accepted side effect of dropping the backend, not a broken requirement)
- **No complex CI/CD** — simple build+test is enough, no deployment pipeline beyond static hosting
- **No flashy UI effects** — simplicity over visual "wow"

## One Key Decision That Changed Direction Mid-Session
After asking "why do we even need a backend?" and actually checking CORS on bball-gm.com (found fully
open — `access-control-allow-origin: *`) — the decision was made to drop the backend entirely and go
with a **pure frontend-only app (SPA)**. This wasn't giving up on anything that was asked for — it was
clearing up hidden assumptions that turned out to be unnecessary (see `docs/ai-plan.md`, Key Decisions
#9 and #10).
