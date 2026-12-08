# CampusPlay REST API

Base URL: `/api`. Request and response bodies are JSON. State-changing requests must send `Content-Type: application/json`. Authentication uses the `cp_session` cookie set by `POST /api/auth/login`.

Errors always look like this:
```json
{ "error": { "code": "SCHEDULE_OVERLAP", "message": "This overlaps with …", "details": … } }
```

| Status | Meaning in CampusPlay |
|---|---|
| 200 / 201 / 204 | OK / created (join, new game, new slots) / no content (logout) |
| 400 | Validation failed (`VALIDATION_FAILED` with per-field `details`), bad JSON, or a rule about the input (`MIN_OVER_MAX`, `DEADLINE_IN_PAST`, `SPORT_NOT_SUPPORTED`, …) |
| 401 | Not logged in, or wrong password |
| 403 | Logged in but not allowed (`NOT_VERIFIED`, `FORBIDDEN_ROLE`, `NOT_ORGANIZER`) |
| 404 | Unknown game, slot, user or route (draft games are 404 for non-owners) |
| 409 | Conflict with the current state (`SLOT_TAKEN`, `ALREADY_REGISTERED`, `SCHEDULE_OVERLAP`, `GAME_NOT_JOINABLE`, `INVALID_TRANSITION`, `NOT_REGISTERED`) |
| 413 / 415 / 429 | Body too large / not JSON / rate limited |
| 502 / 503 / 504 | AI provider error / AI rate limit / AI timeout |

## Auth
| Method & path | Who | Body | Response |
|---|---|---|---|
| `POST /auth/login` | anyone (10/min/IP) | `{ email, password }` | `200 { user }` + cookie |
| `POST /auth/logout` | anyone | – | `204` |
| `GET /auth/me` | logged in | – | `200 { user }` |

## Games
| Method & path | Who | Input | Response |
|---|---|---|---|
| `GET /games` | anyone | query: `sport`, `date` (YYYY-MM-DD), `time_of_day` (morning/afternoon/evening), `has_space`, `skill_level`, `status`, `include_past`, `limit` | `200 { count, games[] }`: upcoming OPEN/CONFIRMED games by default |
| `GET /games/:id` | anyone | – | `200 { game }` with `players`, `events`, and `my_status` / `my_waitlist_position` when logged in |
| `POST /games` | organizer, admin | `{ slot_id, sport, title, description?, skill_level?, min_players, max_players, deadline_minutes_before?=120, publish?=true }` | `201 { game }` + `Location` |
| `POST /games/:id/publish` | its organizer, admin | – | `200 { game }` (DRAFT → OPEN) |
| `POST /games/:id/cancel` | its organizer, admin | `{ reason? }` | `200 { game }` |
| `POST /games/:id/join` | verified user | – | `201 { status: REGISTERED or WAITLISTED, waitlist_position, game_confirmed, game }` |
| `POST /games/:id/withdraw` | registered or waitlisted user | – | `200 { withdrawn_from, promoted_user, game }` |
| `GET /me/registrations` | logged in | – | `200 { count, games[] }` (my upcoming games) |
| `GET /facilities` | anyone | – | `200 { facilities[] }` |
| `GET /slots` | organizer, admin | query: `date`, `days`, `facility_id`, `free` | `200 { count, slots[] }` |

## Admin (role admin)
| Method & path | Input | Response |
|---|---|---|
| `GET /admin/users` | query: `verified`, `q`, `limit`, `offset` | `200 { rows, total }` |
| `PATCH /admin/users/:id` | `{ verified: true/false }` | `200 { user }` |
| `POST /admin/slots` | `{ facility_id, date, times: ["18:00", …], duration_minutes?=120, weeks?=1 }` | `201 { created, skipped, slots }` |
| `POST /admin/tick` | – | `200 { confirmed[], cancelled[], completed[] }` (runs the deadline job now) |
| `GET /admin/stats` | – | `200 { users, games, registrations, slots }` |

## AI assistant
| Method & path | Who | Input | Response |
|---|---|---|---|
| `GET /assistant/info` | anyone | – | provider, model, whether the fallback is in use, kill-switch state |
| `POST /assistant/chat` | logged in (15/min) | `{ message, history?: [{role, content}] }` | `200 { answer, trace[], pending_action, steps, usage, ms, provider, model }` |
| `POST /assistant/confirm` | the same user | `{ action_id }` | `200 { tool, args, result }`: runs the proposed join or withdraw, re-checking every rule |
| `POST /assistant/cancel` | the same user | `{ action_id }` | `204` |

`trace[]` is the audit log of one run: `{ step, tool, args, valid, ok, ms, observation }`.

## Other
| Method & path | Response |
|---|---|
| `GET /stream` | Server-Sent Events: `event: game` with `{ type, game }` on every change |
| `GET /evaluation` | Saved AI evaluation runs, the simulation, the test summary, live latency |
| `GET /health` | `{ status: "ok", time, ai_provider }` |

## Example
```bash
curl -c jar -H 'Content-Type: application/json' -d '{"email":"student@campusplay.test","password":"campusplay123"}' localhost:3000/api/auth/login
curl -b jar 'localhost:3000/api/games?sport=volleyball&has_space=true'
curl -b jar -X POST -H 'Content-Type: application/json' -d '{}' localhost:3000/api/games/12/join
curl -b jar -H 'Content-Type: application/json' -d '{"message":"What am I signed up for?"}' localhost:3000/api/assistant/chat
```
