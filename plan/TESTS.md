# Test Plan

Two-phase strategy:
- **Phase A — Basic tests**: written as part of this build, alongside implementation. Covers the
  happy path / core contract of each module. Not exhaustive.
- **Phase B — Deep tests**: a dedicated later pass (may be a separate agent/session) that specifically
  targets the mandatory edge cases below and tries to break things.

## Phase A — Basic Tests (write during implementation, per module)
- `chat/nlu.ts` — a recognized phrase maps to the correct intent
- `chat/gazetteer.ts` — an exact player/team name returns the correct entity
- `actions/actionLayer.ts` — a read action executes and returns data; a write action produces a
  pending-confirmation card instead of executing immediately
- `state/appReducer.tsx` — dispatching an action produces the expected state transition
- `chat/narrator.ts` / `chat/templates.ts` — a known domain event renders its expected template string
- `services/bballGmClient.ts` — a successful API call returns correctly parsed data

## Phase B — Deep Tests / Required Edge Cases (mandatory, from Product Constraints in `notes.md`)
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

## Suggested (not mandatory) Stack
Vitest (matches Vite) + React Testing Library for components + MSW to mock the bball-gm.com API so the
default suite is deterministic and doesn't depend on the live network. A separate, opt-in "live" suite
against the real API can be added if useful, but should never be part of the default test run.
