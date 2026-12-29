# Architecture and scope

The engine receives normalized events through ports. Storage, clock, model and
transport are injected. Platform SDKs belong to adapters; database drivers belong
to storage. The server composes them. Web is an invite-only client of the API.

Memory is isolated by platform, receiving account, room, thread and character.
Account linking never grants memory access by itself. Outgoing results are checked
again before delivery. Unknown deliveries require reconciliation, not blind retry.

Runtime state lives in a separate local data directory. This public repository
contains only implementation, synthetic fixtures and user-facing documentation.
Reference sources, internal design documents, credentials, private conversations,
provider logs and deployment archives must never be committed.

Live integrations are opt-in. Mock checks do not establish real account access.
Deployment or migration must not alter an existing bot implicitly.

## Packages

| Directory            | Responsibility                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `packages/core`      | Normalized input, decisions, rooms, characters, scoped memory, queues, outbox, schedules, media/voice contracts   |
| `packages/providers` | Model-specific text/image/speech requests, HTTP error categories and bounded generation governance                |
| `packages/storage`   | SQLite repository, private objects, signed single-object links, migration, revocation journal and backup recovery |
| `packages/adapters`  | Discord SDK and official Instagram webhook/message transport                                                      |
| `apps/server`        | Authentication, scoped HTTP API, runtime composition, maintenance and platform ownership                          |
| `apps/web`           | React client; all persistence and authorization go through the HTTP API                                           |
| `apps/console`       | Local injected-engine conversation client                                                                         |
| `characters`         | Reviewed fictional character definitions                                                                          |

One process owns one data directory. SQLite writes and journal mutations are synchronous; model and transport I/O run outside transactions. Each room has an independent serial promise queue. Inbox keys include receiving account and native event ID. Room keys include platform, account, room and thread. Delivery actions and individual chunks are durable and uniquely keyed. An interrupted generation becomes a visible failed request; sending becomes unknown and is never blindly replayed. Unprocessed, acknowledged Instagram receipts may still enter the engine within their valid response window.

The database and media are private local state, not a Git working tree. API sessions contain hashes of opaque tokens. Account linking proves an identity but does not broaden memory scope; individual grants are checked at read and delivery time. Permission versions invalidate generated but undelivered results. Deletion paths preserve restrictive intent in a separate flushed journal before changing rows. Late asynchronous work re-reads surviving records and cannot republish deleted payloads.

Temporary messages and files use in-memory stores; durable state contains room metadata only. Deterministic clock/provider/transport ports allow boundary and fault tests without making platform SDKs part of the engine. Platform-specific credentials remain in environment configuration and are not exposed through diagnostic responses.
