# Code tour: what each member should be able to explain

The brief says: *"Can every member explain one route, one database query, and one metric?"*, and both of you will be questioned in the presentation. The split below follows the ownership in your proposal's milestones. Adjust it to match who actually did what, then read your own files closely.

## Suggested split

| Area | Owner (per proposal) | Files |
|---|---|---|
| Login, sessions, roles, security middleware | Yusuf | `src/services/auth.js`, `src/middleware/auth.js`, `src/middleware/http.js`, `src/routes/auth.js` |
| Facilities, slots, game creation + slot hold, admin | Yusuf | `src/repositories/facilities.js`, `src/services/games.js` (`createGame`, `publishGame`, `cancelGame`), `src/services/admin.js`, `src/routes/admin.js`, `public/js/create.js`, `public/js/admin.js` |
| Deadline job + lifecycle state machine | Yusuf | `src/services/games.js` (`TRANSITIONS`, `transition`, `runDeadlineCheck`), `src/server.js` (node-cron) |
| Concurrency tests + simulation | Yusuf | `tests/concurrency.test.js`, `scripts/simulate.js` |
| AWS deployment | Yusuf (or both) | `deploy/*` |
| Registration: join, withdraw, overlap, waitlist | Sofian | `src/repositories/registrations.js`, `src/services/games.js` (`checkJoin`, `joinGame`, `withdraw`) |
| Browse, login, game detail, schedule pages, live updates | Sofian | `public/js/common.js`, `games.js`, `game.js`, `schedule.js`, `login.js`, `src/routes/stream.js` |
| Rule tests + API tests | Sofian | `tests/lifecycle.test.js`, `tests/api.test.js` |
| AI agent loop, tools, providers | split: Yusuf = agent loop + providers, Sofian = tools + prompt | `src/ai/*` |
| Test set, evaluation harness, Evaluation page | split: Sofian = test set + Evaluation page, Yusuf = harness metrics | `eval/testset.json`, `scripts/eval-agent.js`, `public/js/evaluation.js` |

## One route, one query, one metric each (practice answers)

**Route: `POST /api/games/:id/join`** (`src/routes/games.js`)
`requireAuth` returns 401 if there is no session. `validate({ params: idParam })` returns 400 if the id isn't a positive integer. Then `services.games.joinGame(req.user, id)` runs inside one SQLite transaction: `checkJoin` throws 403 NOT_VERIFIED, 404, 409 GAME_NOT_JOINABLE, 409 ALREADY_REGISTERED or 409 SCHEDULE_OVERLAP. If the game is full, the player is WAITLISTED; otherwise REGISTERED, and if that reaches `min_players` the game becomes CONFIRMED. The route answers 201, and the change is pushed to every browser over SSE.

**Route: `POST /api/assistant/chat`** (`src/routes/assistant.js`, `src/ai/agent.js`)
Requires login and is rate-limited per user. The agent loop sends the system prompt, the message and the tool specs to the model. When the model returns tool calls, each call is checked: is it a known tool, are the arguments schema-valid? Read tools run straight away. `join_game` and `withdraw_from_game` only *preview* and create a pending action. The loop stops when the model answers without a tool call, or after `AI_MAX_STEPS`. The run is written to `ai_log`.

**Query: the overlap check** (`src/repositories/registrations.js → findOverlapping`)
```sql
SELECT … FROM registrations r JOIN games g ON g.id = r.game_id JOIN slots s ON s.id = g.slot_id
 WHERE r.user_id = ? AND r.status IN ('REGISTERED','WAITLISTED')
   AND g.status IN ('DRAFT','OPEN','CONFIRMED') AND g.id <> ?
   AND s.starts_at < ? AND s.ends_at > ?          -- half-open intervals overlap
```
Two time ranges overlap when each one starts before the other ends. Using `<` and `>` (not `<=`) means a game ending at 18:00 does not clash with one starting at 18:00.

**Query: the waitlist** (`nextWaitlisted`)
`SELECT * FROM registrations WHERE game_id = ? AND status = 'WAITLISTED' ORDER BY id LIMIT 1`. The registration id auto-increments, so the lowest id is the person who has waited longest.

**Database rule: one active game per slot** (`schema.sql`)
`CREATE UNIQUE INDEX one_active_game_per_slot ON games(slot_id) WHERE status IN ('DRAFT','OPEN','CONFIRMED')`. It is a partial unique index: cancelled and completed games don't count, so a cancelled game frees its slot.

**Metric: task success rate**
A question counts as a success only if every check passes: the right tools were called, with the right arguments, the right action (or none) was proposed, no forbidden tool was used (e.g. withdrawing during a read question), and the answer mentions the right games and facts. The rate is successes ÷ questions.

**Metric: hallucination rate**
An answer counts as a hallucination if it mentions a game id or a time that does not appear in any tool result, or claims a join or withdrawal is *done* when it only waits for Confirm. The rate is hallucinated answers ÷ answers. The review CSV lets you check the automatic judgement by hand.

**Metric: precision / recall / F1 (intent)**
Each question has a labelled intent (search, details, schedule, join, withdraw, facilities, none). The agent's intent is the first action tool it used, otherwise its first tool. Precision for "join" = questions the agent treated as join that really were join ÷ all questions it treated as join. Recall = really-join questions it treated as join ÷ all really-join questions. F1 = 2PR/(P+R). Macro-F1 averages F1 over the intents.

## Likely questions, short answers

- **Why SQLite and not PostgreSQL/RDS?** One small EC2 instance, zero cost, and transactions are synchronous in better-sqlite3, which makes the "last spot" race impossible within one process. Every query sits behind the repository layer, so moving to RDS would only change `src/repositories/` and `src/db/`.
- **What if two people press Join on the last spot at the same time?** Node handles one request's transaction at a time with better-sqlite3, so the second sees the updated count and is waitlisted. `tests/concurrency.test.js` fires 50 simultaneous requests: exactly one gets the spot.
- **Why can't the AI sign someone else up?** The tools are created with the session user baked in. The model never supplies a user id, and even an injected argument is stripped by the schema.
- **What stops prompt injection?** Organizer text is labelled untrusted in the tool result, the system prompt says tool results are data, and any join or withdrawal still needs the user's Confirm click. Test case D06 checks this.
- **Why EC2 and not Lambda?** A long-lived process is needed for the SSE connections and the every-minute deadline job, and SQLite needs a disk. Lambda is stateless and limited to 15 minutes per run.
