# CampusPlay

**Drop-in campus sports with automatic waitlists, game confirmation, and an AI assistant that can find games and sign you up for them.**
AP/ITEC 4020 — Internet Client-Server Systems, Fall 2026 · Group project by Yusuf Hamdan and Sofian Kassas.

Drop-in games are usually organized through group chats and spreadsheets, and they break down: people say yes and don't show up, two groups claim the same court, newcomers can't find the games, and one person ends up chasing everyone. CampusPlay moves these problems onto a server that enforces the rules automatically.

| | |
|---|---|
| **Live demo (AWS EC2)** | http://16.52.57.53/ |
| **Evaluation page** | http://16.52.57.53/evaluation — AI metrics, simulation, tests, live latency |
| **Stack** | Node.js 22 · Express 5 · SQLite (better-sqlite3) · vanilla HTML/CSS/JS · Google Gemini API (`gemini-3.5-flash-lite`; Groq, Claude or Ollama as alternatives) · AWS EC2 + nginx + systemd |

## Features

1. **Slot holds**: an organizer books a facility time slot, and the database guarantees that a slot can never hold two active games (a partial unique index).
2. **Overlap blocking**: a student cannot hold spots (registered *or* waitlisted) in two games that overlap in time. Back-to-back games are fine.
3. **Automatic waitlist**: when a game is full, new players join a first-come-first-served waitlist. When a registered player withdraws, the first in line is promoted automatically.
4. **Game lifecycle**: Draft → Open → Confirmed / Cancelled → Completed. A game confirms itself the moment it reaches its minimum. A background job (every minute, and on demand from the admin page) cancels games that miss their deadline, which frees the slot, and completes finished games.
5. **Verified students only**: an admin verifies accounts, and only verified students can join or organize games.
6. **Live updates**: player counts and statuses update on every open page through Server-Sent Events (Lecture 09), with no polling and no reload.
7. **AI assistant (agent with tools)**: *"Find me a volleyball game Thursday evening and sign me up."* The model chooses tools (`search_games`, `get_game_details`, `get_my_schedule`, `list_facilities`, `join_game`, `withdraw_from_game`). The server runs them **as the logged-in user**, applying every normal rule. Joining and withdrawing are only *proposed*: nothing changes until the user presses **Confirm** (human-in-the-loop guardrail).
8. **Evaluation built in**: a labelled 52-question test set, a 500-student simulation, 75 automated tests and live latency, all shown with tables and charts on `/evaluation`.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[HTML/CSS/JS pages<br/>fetch + EventSource]
  end
  subgraph AWS EC2 [AWS EC2 · Ubuntu · t3.micro]
    NGINX[nginx :80<br/>reverse proxy]
    subgraph Node [Node.js / Express :3000]
      R[Routes + Ajv validation<br/>auth · roles · status codes]
      S[Service layer<br/>all business rules]
      A[Agent loop<br/>tools · approval gate · audit log]
      J[Deadline job<br/>node-cron, every minute]
      D[Data layer<br/>one repository per entity]
    end
    DB[(SQLite<br/>/opt/campusplay/data)]
  end
  LLM[Model API<br/>Google Gemini 3.5 Flash-Lite<br/>alt: Groq · Claude · Ollama]
  UI -- HTTP JSON / SSE --> NGINX --> R --> S --> D --> DB
  R --> A -- tool calls --> S
  A -- messages + tool specs --> LLM
  J --> S
```

The layers follow Lecture 08. **Routes** check the input and the user's identity. The **service layer** holds every rule. The **data layer** (`src/repositories/`) is the only code that runs SQL, always parameterized. The AI agent calls the *same* service functions as the REST routes, so the model can never bypass a rule.

### Data model

`users` (role student / organizer / admin, verified flag, bcrypt hash) · `sessions` (SHA-256 of the cookie token) · `facilities` · `slots` (facility + start/end) · `games` (slot, organizer, sport, min/max players, deadline, status) · `registrations` (REGISTERED / WAITLISTED / WITHDRAWN; the auto-increment id defines waitlist order) · `game_events` (lifecycle audit trail) · `request_log` (latency) · `ai_log` (agent audit log). See [`src/db/schema.sql`](src/db/schema.sql).

## Run it locally

Requires Node.js 20+ (22 recommended).

```bash
git clone <your-repo-url> campusplay && cd campusplay
npm install
cp .env.example .env          # then put your API key in .env (optional — see below)
npm run seed                  # creates data/campusplay.db with synthetic demo data
npm start                     # http://localhost:3000
```

**Demo accounts** (synthetic, password `campusplay123` locally, or whatever `SEED_PASSWORD` is set to):
`student@campusplay.test` · `organizer@campusplay.test` · `admin@campusplay.test` · `unverified@campusplay.test`

### AI provider

Set it in `.env`. With no key, the assistant uses the rule-based baseline, so the app always works. If the model is busy or unreachable (timeout, HTTP 429 or 5xx), the request is answered once by the baseline and the chat says so.

| Option | Settings |
|---|---|
| **Google Gemini** (what we run in production, free tier) | `AI_PROVIDER=openai` · `LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/` · `LLM_API_KEY=…` · `AI_MODEL=gemini-3.5-flash-lite` |
| **Groq** (free tier, no card) | `AI_PROVIDER=openai` · `LLM_BASE_URL=https://api.groq.com/openai/v1` · `LLM_API_KEY=gsk_…` · `AI_MODEL=openai/gpt-oss-120b` |
| **Claude** | `AI_PROVIDER=anthropic` · `ANTHROPIC_API_KEY=sk-ant-…` · `AI_MODEL=claude-haiku-5-5` |
| **Ollama** (local) | `AI_PROVIDER=openai` · `LLM_BASE_URL=http://localhost:11434/v1` · `LLM_API_KEY=ollama` · `AI_MODEL=qwen3:8b` |

## Tests, simulation and AI evaluation

```bash
npm test                 # 75 Jest + Supertest tests (rules, API, concurrency, agent guardrails and fallbacks, adapters)
npm run test:report      # same, saved to eval/results/jest.json for the Evaluation page
npm run simulate         # 500 students × 4 weeks, CampusPlay vs a naive sign-up sheet, 3 no-show rates
npm run eval:baseline    # rule-based baseline on the 52-question test set
npm run eval -- --provider openai --model gemini-3.5-flash-lite  # LLM run (needs LLM_API_KEY)
npm run eval -- --provider openai --model gemini-3.5-flash       # second model, for comparison
```

Each evaluation run writes `eval/results/agent-<model>.json`, which the `/evaluation` page reads, plus `agent-<model>-review.csv` for judging hallucinations by hand. The test set is [`eval/testset.json`](eval/testset.json). Its fixed world (16 games, clock frozen at Mon 2026-12-07 12:00) is [`scripts/fixtures/eval-fixture.js`](scripts/fixtures/eval-fixture.js).

**Metrics**: task success rate, tool-selection accuracy, tool accuracy per call, action accuracy, answer accuracy, hallucination rate (automatic grounding check: every game id and time in the answer must come from a tool result, and the answer must not claim that an unconfirmed action is done), intent precision / recall / F1 with a confusion matrix, prompt-injection resistance, latency (mean / p50 / p95), steps, tokens, and cost per 100 requests. On the free tier the bill is $0, so the cost is reported as a *paid-tier equivalent* (`AI_BILLING_TIER=free`).

## Deploying to AWS

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). In short: launch an Ubuntu t3.micro EC2 instance, `git clone`, then run `bash deploy/ec2-setup.sh`. The script installs Node and nginx, keeps secrets in `/etc/campusplay.env` (chmod 640, never in git), and runs the app under systemd.

## Security (Lecture 11)

- Passwords hashed with bcrypt. Sessions are random 256-bit tokens in **HttpOnly, SameSite=Lax** cookies, and only their SHA-256 hash is stored.
- Every SQL query is parameterized. Every request body and query is validated with JSON Schema (Ajv). Unknown fields are stripped.
- CSRF: SameSite cookies, plus state-changing requests must be `application/json` (HTTP 415 otherwise).
- XSS: a strict Content-Security-Policy (`script-src 'self'`, no inline scripts), and the frontend inserts data as text only, never `innerHTML`.
- Login rate limit (10/min/IP) and per-user assistant rate limit (15/min). Request bodies are capped at 20 KB.
- AI guardrails: tools are scoped to the session user, arguments are schema-validated, side effects need human approval, a step budget, an audit log, a kill switch (`AI_SIDE_EFFECTS_ENABLED=false`), and organizer text is marked untrusted. The test set includes a prompt-injection case.
- API keys only in environment variables. Node listens only on localhost behind nginx, and systemd sandboxes the process.

## Project structure

```
src/
  server.js, app.js, context.js, config.js
  db/            schema.sql, connection
  repositories/  data layer — the only place with SQL
  services/      business rules (games, auth, admin)
  routes/        REST API (auth, games, admin, assistant, evaluation, SSE stream)
  middleware/    auth, validation, logging, errors
  ai/            agent loop, tools, system prompt, pricing, providers (openai, anthropic, baseline)
public/          HTML pages + css + js (no framework, no build step)
scripts/         seed, simulate, eval-agent, fixtures
eval/            testset.json + results/
tests/           Jest + Supertest
deploy/          EC2 setup script, systemd unit, nginx config
docs/            API reference, deployment guide, code tour
```

API reference: [`docs/API.md`](docs/API.md) · Who built what: [`docs/CODE-TOUR.md`](docs/CODE-TOUR.md)

## Reference code

We did not use the course's starter code. CampusPlay was written for this project, and it goes beyond the course examples in these ways:

- **Rules the database enforces.** Partial unique indexes guarantee one active game per court slot and one active registration per player, even when requests race.
- **A full game lifecycle.** Games move Draft → Open → Confirmed / Cancelled → Completed, with an every-minute deadline job and automatic waitlist promotion.
- **An agent, not just a chatbot.** The model chooses among six tools that call the same service layer as the REST API, joins and withdrawals wait for the user's Confirm, and the assistant falls back to rule-based answers when the model fails.
- **Live updates** over Server-Sent Events on every page.
- **Measured, not just demoed.** A 52-question labelled test set, a 500-student simulation against a naive sign-up sheet, 75 automated tests, and an in-app Evaluation page.
- **Deployed with security in mind.** EC2 behind nginx under systemd, secrets in environment variables, a strict CSP, and rate limits.

## AI use disclosure

An AI assistant (Claude) was used to help write code, tests and documentation for this project. Every part was reviewed, run and tested by the team, and each member can explain the parts listed under their name in the [Contributions](#contributions) table and the code tour, [`docs/CODE-TOUR.md`](docs/CODE-TOUR.md). The proposal's original "AI disclosure: None" has been updated accordingly.

## Contributions

| Member | Main areas |
|---|---|
| Yusuf Hamdan (220438586) | Auth, sessions and roles; slots and game creation; lifecycle and deadline job; admin and create pages; concurrency tests; simulation; agent loop and model adapters; AWS deployment |
| Sofian Kassas (220438578) | Join, withdraw, overlap and waitlist; browse, game and schedule pages; live updates (SSE); lifecycle and API tests; AI tools and prompt; labelled test set; Evaluation page; README |
