# Backup, privacy journal and recovery

The running server creates a SQLite online snapshot and copies the immutable
media objects referenced by that snapshot. Local and configured S3 objects become
private backup files. An incomplete copy is not offered as a valid backup. The
manifest hashes the database and each copied file. Recognized backups older than
7 days are removed after a successful new backup. Automatic maintenance checks
once a minute and creates a daily backup after an owner exists.

Use the owner's Operations screen to create a backup and verify its checksums and
recovery conditions. `npm run backup` creates the same backup locally. Backups live
under DATA_DIR/backups. Keep them private: they contain account password hashes,
conversations and files. Environment credentials are not included.

## Preserve restrictions independently

Keep DATA_DIR/revocations.jsonl **and** its matching .head file separately from
snapshots, in a private current copy. The journal contains IDs and restrictive
changes, not message or file bodies. It is flushed before a privacy mutation is
written to the DB. If a DB transaction later fails, recovery conservatively honors
the restrictive intent. This can omit data rather than revive a deletion.

A snapshot records the journal watermark from before its DB copy. Recovery
verifies the complete matching latest journal/head and reapplies later removals,
redactions, shortened expiration, lower ceilings, link/grant revocation and
schedule cancellation. Current expiration is also applied. Corrupt, truncated,
mismatched or older-than-backup journals are rejected. Do not substitute the
journal copy inside an old backup for a separately preserved latest copy.

If both the current disk and every current journal copy are lost, a snapshot
cannot reveal deletions made after it. Recovery refuses an incomplete journal;
do not claim those later restrictions were recovered from an older copy.

## Restore into a new directory

1. Stop the new application and every external sender. Keep the old bot unchanged.
2. Verify with `npm run restore -- --verify --from=/private/backup-ID --latest-journal=/private/current/revocations.jsonl --latest-head=/private/current/revocations.jsonl.head`.
3. Restore with the same arguments, omit --verify, and add `--to=/private/new-data`.
   The destination must be new or empty; an existing database is never overwritten.
4. Start with DATA_DIR pointing at the restored directory. Login sessions and
   invites have been cleared. Web generation, Discord and Instagram delivery are
   paused, scheduled work is cancelled, account links and memory grants are off,
   and old pending deliveries are cancelled or quarantined as unknown.
5. Review restored data and unknown deliveries locally. Prove external accounts
   again and explicitly enable only the intended memory grants and platforms.

Recovery stages and verifies data before publishing the destination directory.
Deleted or expired media are not copied back. Surviving objects are restored to
private local storage even when the source used S3. Physical cleanup failures on
external storage are retried after access has already been revoked; logical
revocation is not a claim of forensic erasure from old private backups or S3.
