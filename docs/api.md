# HTTP API contract

Prefix: `/api/v1`. JSON requests use `X-NHS-Request: 1` and a same-origin HttpOnly session cookie.
No public signup. Setup is one-time and requires the local bootstrap code. Errors have an `error` field.
Validation is 400, missing session 401, forbidden operations 403, invisible rooms 404, login throttling 429.

| Method | Path                                | Access                            |
| ------ | ----------------------------------- | --------------------------------- |
| GET    | `/api/v1/characters`                | authenticated room/resource scope |
| POST   | `/api/v1/characters`                | owner                             |
| PATCH  | `/api/v1/characters/:id`            | owner                             |
| GET    | `/api/v1/characters/:id/revisions`  | authenticated room/resource scope |
| POST   | `/api/v1/characters/:id/clone`      | owner                             |
| POST   | `/api/v1/characters/:id/restore`    | owner                             |
| DELETE | `/api/v1/characters/:id`            | owner                             |
| POST   | `/api/v1/characters/:id/preview`    | authenticated room/resource scope |
| GET    | `/api/v1/rooms/:id/settings`        | authenticated room/resource scope |
| PATCH  | `/api/v1/rooms/:id/settings`        | authenticated room/resource scope |
| GET    | `/api/v1/memories`                  | authenticated room/resource scope |
| POST   | `/api/v1/memories`                  | authenticated room/resource scope |
| PATCH  | `/api/v1/memories/:id`              | authenticated room/resource scope |
| DELETE | `/api/v1/memories/:id`              | authenticated room/resource scope |
| GET    | `/api/v1/summaries`                 | authenticated room/resource scope |
| POST   | `/api/v1/summaries/:id/approve`     | authenticated room/resource scope |
| GET    | `/api/v1/schedules`                 | authenticated room/resource scope |
| POST   | `/api/v1/schedules`                 | authenticated room/resource scope |
| DELETE | `/api/v1/schedules/:id`             | authenticated room/resource scope |
| GET    | `/api/v1/admin/status`              | owner                             |
| GET    | `/api/v1/admin/settings`            | owner                             |
| PATCH  | `/api/v1/admin/settings`            | owner                             |
| GET    | `/api/v1/admin/usage`               | owner                             |
| GET    | `/api/v1/admin/deliveries`          | owner                             |
| PATCH  | `/api/v1/admin/deliveries/:id`      | owner                             |
| GET    | `/api/v1/links`                     | authenticated room/resource scope |
| POST   | `/api/v1/links`                     | authenticated room/resource scope |
| POST   | `/api/v1/links/:id/confirm`         | authenticated room/resource scope |
| DELETE | `/api/v1/links/:id`                 | authenticated room/resource scope |
| GET    | `/api/v1/memories/:id/grants`       | authenticated room/resource scope |
| POST   | `/api/v1/memories/:id/grants`       | authenticated room/resource scope |
| GET    | `/health`                           | public session/bootstrap contract |
| GET    | `/api/v1/session`                   | public session/bootstrap contract |
| POST   | `/api/v1/session`                   | public session/bootstrap contract |
| POST   | `/api/v1/session/setup`             | public session/bootstrap contract |
| POST   | `/api/v1/invites/accept`            | public session/bootstrap contract |
| DELETE | `/api/v1/session`                   | public session/bootstrap contract |
| POST   | `/api/v1/invites`                   | owner                             |
| GET    | `/api/v1/rooms`                     | authenticated room/resource scope |
| POST   | `/api/v1/rooms`                     | authenticated room/resource scope |
| PATCH  | `/api/v1/rooms/:id`                 | authenticated room/resource scope |
| GET    | `/api/v1/rooms/:id/members`         | authenticated room/resource scope |
| POST   | `/api/v1/rooms/:id/members`         | authenticated room/resource scope |
| DELETE | `/api/v1/rooms/:id/members/:userId` | authenticated room/resource scope |
| GET    | `/api/v1/rooms/:id/messages`        | authenticated room/resource scope |
| POST   | `/api/v1/rooms/:id/messages`        | authenticated room/resource scope |
| POST   | `/api/v1/turns/:id/cancel`          | authenticated room/resource scope |
| POST   | `/api/v1/turns/:id/regenerate`      | authenticated room/resource scope |
| GET    | `/api/v1/rooms/:id/events`          | authenticated room/resource scope |

Message POST returns 202 with a stable turn ID. A repeated clientRequestId is deduplicated.
SSE carries status only; reconnect with Last-Event-ID, then fetch messages. Unchecked output is withheld.
Preview calls the configured provider without writing conversation, memory or character state.
Unknown deliveries are reconciled by an owner; reconciliation never sends another message.
