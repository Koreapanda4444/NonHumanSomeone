# Optional legacy import

Import is opt-in. Start the new app in its own DATA_DIR and create its owner first.
Stop the new app for the import. Keep the old bot, source JSON, .env, personas,
Git directory and generated files unchanged. Do not copy that directory into Git.

Create a private mapping JSON. Identify ownerName (or ownerId), select
includeMessages/includeGuildSettings, and map each allowed legacy key explicitly:

```json
{
  "ownerName": "your-new-local-owner",
  "includeMessages": true,
  "includeGuildSettings": false,
  "rooms": {
    "discord:dm:synthetic-user": {
      "platform": "web",
      "externalUserId": "synthetic-user",
      "name": "이전 개인 대화"
    }
  }
}
```

For a mapped Discord/Instagram destination also supply accountId and
externalRoomId. Instagram sender-only records cannot identify the receiving
account by themselves. Author-scoped public channel history may only become a
separate personal Web archive, never an automatically merged group history.
Character files are not imported. Select an existing reviewed character ID.

Run `npm run migrate -- --state=/private/source.json --mapping=/private/map.json`.
Optionally add `--settings=/private/settings.json`. Review convertible, skipped
and conflict counts, then repeat with `--apply` to apply atomically. A repeated
identical source and mapping applies zero additional rows. A conflicting occupied
room or guild setting is refused; replacing guild settings is a separate explicit
mapping choice. Global legacy overrides and secrets are never imported.

Opaque response IDs are skipped when local text is absent. Missing timestamps,
expired records, unknown authors and out-of-range content are skipped. Imported
message timestamps retain the record's timestamp precision. Assistant delivery
is unknown unless deliveryConfirmed is explicitly set in that destination map.
Import never sends a message or recreates missing provider text. External account
proof and memory grants remain separate actions after import.
