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
