# Instagram account preparation

This adapter targets Instagram API with Instagram Login and professional accounts.
It uses graph.instagram.com, a deliberately configured Graph version, the account
ID and its own access token. It does not reuse the former Facebook me/messages
path. Instagram Login documents instagram_business_basic and
instagram_business_manage_messages permissions. Check the current dashboard's
access level, test roles, account type and subscribed message events for the exact
app before enabling it. Account eligibility cannot be established by local tests.

Protocol sources:

- [Instagram Login changelog](https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/)
- [Webhook verification and signatures](https://developers.facebook.com/docs/graph-api/webhooks/getting-started)
- [Instagram webhook event reference](https://developers.facebook.com/docs/graph-api/webhooks/reference/instagram/)
- [Instagram messaging updates](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog)

Expose only /webhooks/instagram over a valid public HTTPS endpoint. The web and
admin API should remain local or behind private access. Configure META_APP_SECRET,
META_VERIFY_TOKEN, META_ACCESS_TOKEN, INSTAGRAM_ACCOUNT_ID and META_GRAPH_VERSION.
Leave INSTAGRAM_ENABLED=false until the test account and callback are ready.

GET verification checks mode and token, returning only the challenge. POST checks
the HMAC of the exact raw bytes before parsing. Missing or incorrect signatures
are always rejected. Normalized message events are committed before acknowledgment.
Receiving account and sender jointly identify a private conversation; echoes and
self events are ignored. Unsupported events do not become fabricated messages.

Use a normal user-initiated DM for the first round trip. The conservative sender
window is 24 hours; ad-specific extensions are not assumed. Groups, unsolicited
messages and real-time Instagram voice are not exposed as supported features.
Image capability must be verified separately before enabling image generation.

Keep the live test receipt private. An accepted synthetic signed webhook proves
local validation, not Meta permission, subscription or live delivery.

## Operator check tool

`npm run instagram:check` runs the synthetic receive/deduplicate/generate/send
contract without tokens. Add `-- --record` to keep a private runtime receipt.

For an explicitly authorized test account, set INSTAGRAM_LIVE_TEST=true and run
`npm run instagram:check -- --live`. This checks account read access only; it does
not claim messaging permission. To test a reply, first receive a fresh DM from
the designated INSTAGRAM_TEST_RECIPIENT through the real callback. Then run with
`--live --send --inbound=THE_MESSAGE_ID --record`. The sender must match that
stored receipt and remain inside the conservative response window. A stable
outbox action prevents repeated test sends for the same inbound ID. Unknown
results require external reconciliation. The tool never changes subscriptions,
app permissions or production bot settings. Runtime receipts are ignored by Git.
