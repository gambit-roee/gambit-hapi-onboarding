# Trade Machine Chatbot

A chatbot that operates the **real** [bball-gm.com](https://bball-gm.com) NBA trade machine. The
actual site renders in the page; a chat sidebar drives it — build and validate trades, sign free
agents, commit trades — and everything you do on the site itself gets narrated back into the chat
feed. Full architecture and decisions: [`plan/notes.md`](./plan/notes.md).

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

- The site runs in an iframe sharing our localStorage.
- **Chat → site**: chat validates trades against the real `/trades/validate` CBA engine, then
  writes commits/signings using the site's own (versioned) localStorage schemas and reloads the
  iframe — the real UI shows the change. Every write validates the stored shape first and fails
  loud on a mismatch rather than corrupting the site's data.
- **Site → chat**: a poller diffs the site's localStorage and narrates actions you perform in the
  real UI into the chat feed.
- The in-progress draft is shown in a live overlay tray floated over the site (it only exists on
  the site once committed).

If the site ever ships a `storage`-event listener or postMessage API, the same bridge upgrades to
fully-native live updates (no reload) — see `src/services/siteBridge.ts`.

## Architecture Overview
- **React + TypeScript + Vite**, no backend (the "proxy" is static rewrite config)
- **State**: one React Context + `useReducer` shared by the chat, the trade tray, and the site
  bridge
- **NLU**: rule-based (keyword matching + a gazetteer of real player/team names built from the API
  at load time) — no LLM, no external AI API; anything ambiguous becomes a clarification question,
  never a guess
- **Guardrails**: state-changing actions (sign, commit trade) always go through an explicit
  confirmation card — never free-text "yes" — and re-check state at confirm time
- Full details, all decisions, and rationale: see [`plan/notes.md`](./plan/notes.md)

## Testing
```
npm test        # offline suite (MSW-mocked API, in-memory localStorage) — deterministic
npm run test:live  # opt-in live end-to-end session against the real bball-gm.com API
```

## Demo
_TBD — link will be added once deployed to Vercel._
