# Trade Machine Chatbot

A chatbot for the Basketball GM trade machine (bball-gm.com). Every action you can do in the UI, you
can also do by chatting — and every action (from either side) shows up as a readable message in the
chat feed. Full architecture and decisions: [`plan/notes.md`](./plan/notes.md).

## Running Locally
```
npm install
npm run dev
```
Then open the printed local URL in your browser.

## Hosting
Deployed on [Vercel](https://vercel.com) as a static site. There is no backend/serverless function —
the whole app is a client-side React SPA that calls `bball-gm.com/api` directly from the browser
(CORS is open on that API, so no proxy is needed).

## Architecture Overview
- **React + TypeScript + Vite**, no backend
- **State**: one React Context + `useReducer`, shared by both the main UI and the chat widget — this
  is what keeps the two in sync in real time
- **NLU**: rule-based (keyword matching + a gazetteer of real player/team names built from the API at
  load time) — no LLM, no external AI API
- Full details, all decisions, and rationale: see [`plan/notes.md`](./plan/notes.md)

## Demo
_TBD — link will be added once deployed._
