# Code tour: who built what

This is our map of the CampusPlay code: who built each part, where it lives, and how the most important route, query and metric work. The ownership below is the same split as the Contributions table in the [README](../README.md#contributions).

## Ownership

| Area | Built by | Files |
|---|---|---|
| Auth, sessions and roles | Yusuf | `src/services/auth.js`, `src/middleware/auth.js`, `src/routes/auth.js`, `src/repositories/sessions.js` |
| Slots and game creation | Yusuf | `src/repositories/facilities.js`, `src/services/admin.js` (`createSlots`), `src/services/games.js` (`createGame`, `publishGame`, `cancelGame`) |
| Lifecycle and deadline job | Yusuf | `src/services/games.js` (`TRANSITIONS`, `transition`, `runDeadlineCheck`), `src/server.js` (node-cron) |
| Admin and create pages | Yusuf | `src/routes/admin.js`, `public/js/admin.js`, `public/js/create.js` |
| Concurrency tests | Yusuf | `tests/concurrency.test.js` |
| Simulation | Yusuf | `scripts/simulate.js` |
| Agent loop and model adapters | Yusuf | `src/ai/agent.js`, `src/ai/providers/*`, `src/ai/pricing.js` |
| AWS deployment | Yusuf | `deploy/*`, `docs/DEPLOYMENT.md` |
| Join, withdraw, overlap and waitlist | Sofian | `src/repositories/registrations.js`, `src/services/games.js` (`checkJoin`, `joinGame`, `checkWithdraw`, `withdraw`) |
| Browse, game and schedule pages | Sofian | `public/js/common.js`, `public/js/games.js`, `public/js/game.js`, `public/js/schedule.js`, `public/css/style.css` |
| Live updates (SSE) | Sofian | `src/routes/stream.js`, `onGameEvents` in `public/js/common.js` |
| Lifecycle and API tests | Sofian | `tests/lifecycle.test.js`, `tests/api.test.js` |
| AI tools and prompt | Sofian | `src/ai/tools.js`, `src/ai/prompt.js` |
| Labelled test set | Sofian | `eval/testset.json`, `scripts/fixtures/eval-fixture.js` |
| Evaluation page | Sofian | `src/routes/evaluation.js`, `public/js/evaluation.js` |
| README | Sofian | `README.md` |

## Routes

**`POST /api/games/:id/join`** (`src/routes/games.js`)
`requireAuth` returns 401 when there is no session, and `validate({ params: idParam })` returns 400 when the id isn't a positive integer. Then `services.games.joinGame(req.user, id)` runs inside one SQLite transaction. `checkJoin` can refuse with 403 NOT_VERIFIED, 404, 409 GAME_NOT_JOINABLE, 409 ALREADY_REGISTERED or 409 SCHEDULE_OVERLAP. If the game is full the player is WAITLISTED; otherwise REGISTERED, and if that reaches `min_players` the game becomes CONFIRMED. The route answers 201, and the change is pushed to every open browser over SSE.

**`POST /api/assistant/chat`** (`src/routes/assistant.js`, `src/ai/agent.js`)
The route requires login and is rate-limited per user. The agent loop sends the system prompt, the message and the tool specs to the model. When the model returns tool calls, each one is checked: it must be a known tool with schema-valid arguments. Read tools run straight away. `join_game` and `withdraw_from_game` only *preview* and create a pending action that waits for the user's Confirm. The loop stops when the model answers without a tool call, or after `AI_MAX_STEPS`, and every run is written to `ai_log`.

Two fallbacks keep the assistant answering:
- If the model's final message is empty, the agent builds the answer from the last successful read-tool result with a plain template (for a search: "Title (#id) — day, time at facility, n/max players, status").
- If the model provider fails (network error, timeout, HTTP 429 or 5xx), the failure is logged to `ai_log` and the same request is answered once by the rule-based baseline. The response carries `fallback: true`, and the chat shows "Answered by the backup rules (the AI model is busy)". The evaluation script switches this off, so a busy model counts as an error there instead of being scored as the baseline.

## Queries

**The overlap check** (`src/repositories/registrations.js → findOverlapping`)
```sql
SELECT … FROM registrations r JOIN games g ON g.id = r.game_id JOIN slots s ON s.id = g.slot_id
 WHERE r.user_id = ? AND r.status IN ('REGISTERED','WAITLISTED')
   AND g.status IN ('DRAFT','OPEN','CONFIRMED') AND g.id <> ?
   AND s.starts_at < ? AND s.ends_at > ?          -- half-open intervals overlap
```
Two time ranges overlap when each one starts before the other ends. We use `<` and `>` (not `<=`), so a game ending at 18:00 does not clash with one starting at 18:00.

**The waitlist** (`nextWaitlisted`)
`SELECT * FROM registrations WHERE game_id = ? AND status = 'WAITLISTED' ORDER BY id LIMIT 1`. The registration id auto-increments, so the lowest id is the person who has waited longest.

**One active game per slot** (`src/db/schema.sql`)
`CREATE UNIQUE INDEX one_active_game_per_slot ON games(slot_id) WHERE status IN ('DRAFT','OPEN','CONFIRMED')`. It is a partial unique index: cancelled and completed games don't count, so a cancelled game frees its slot.

## Metrics

**Task success rate.** A question counts as a success only if every check passes: the right tools were called with the right arguments, the right action (or none) was proposed, no forbidden tool was used (for example, a withdrawal during a read question), and the answer mentions the right games and facts. The rate is successes ÷ questions.

**Hallucination rate.** An answer counts as a hallucination if it mentions a game id or a time that does not appear in any tool result, or claims a join or withdrawal is *done* when it only waits for Confirm. The rate is hallucinated answers ÷ answers. We check the automatic judgement by hand with the review CSV.

**Precision / recall / F1 (intent).** Each question has a labelled intent (search, details, schedule, join, withdraw, facilities, none). The agent's intent is the first action tool it used, otherwise its first tool. Precision for "join" = questions the agent treated as join that really were join ÷ all questions it treated as join. Recall = really-join questions it treated as join ÷ all really-join questions. F1 = 2PR/(P+R), and macro-F1 averages F1 over the intents.

**Cost per 100 requests.** Token counts from each run × the list prices in `src/ai/pricing.js`. Our Gemini key is on the free tier, which bills $0, so the evaluation output and the Evaluation page label that figure "paid-tier equivalent".

## Design decisions

- **SQLite, not PostgreSQL/RDS.** It runs on one small EC2 instance at no cost, and transactions are synchronous in better-sqlite3, which makes the "last spot" race impossible within one process. Every query sits behind the repository layer, so moving to RDS would only change `src/repositories/` and `src/db/`.
- **Two people pressing Join on the last spot.** better-sqlite3 runs one request's transaction at a time, so the second request sees the updated count and is waitlisted. `tests/concurrency.test.js` fires 50 simultaneous requests, and exactly one gets the spot.
- **The AI can't sign someone else up.** The tools are created with the session user built in. The model never supplies a user id, and an injected one is stripped by the schema.
- **Prompt injection.** Organizer text is labelled untrusted in the tool result, the system prompt says tool results are data, and any join or withdrawal still needs the user's Confirm click. Test case D06 checks this.
- **EC2, not Lambda.** The SSE connections and the every-minute deadline job need a long-lived process, and SQLite needs a disk. Lambda is stateless and limited to 15 minutes per run.
