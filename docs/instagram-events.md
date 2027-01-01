# Instagram DM events

NHS uses the official Instagram Login messaging endpoint. Configure the receiving professional account, Graph version, token, webhook verification token and app secret explicitly. The webhook verifies the raw-body signature, commits accepted messages, and acknowledges the request before model work. It does not scrape Instagram.

Only inbound `messages` containing text or supported attachments enter conversation processing. `messaging_seen` (`read.mid`) records a deduplicated read receipt; it never calls a model or opens the response window. Echoes, self/test sends and deleted-message notifications do not create replies. Reactions, referrals, postbacks, edits and unknown fields are acknowledged without treating their payload as chat instructions. NHS does not promise remote edit/delete synchronization.

Pending messages are sorted by the event timestamp within each receiving-account/conversation queue. Queues run independently. A message arriving after a newer message has already been accepted is labelled `lateArrival`; previously sent answers cannot be retrospectively reordered. The original event time remains distinct from receipt and processing time. Duplicate IDs are scoped to the receiving account, including after restart.

The latest accepted inbound **message**, scoped to that account and sender, controls the standard 24-hour response window. Read receipts do not extend it. The client checks the window again before every outbound piece. Expired work does not start model processing. NHS does not use human-agent tags to extend automated replies. Sending remains subject to account permissions and platform approval; local mocks do not establish live account eligibility.

Official references checked during implementation (2027-01-01):

- [Instagram webhook reference](https://developers.facebook.com/docs/graph-api/webhooks/reference/instagram/)
- [Meta messaging policy and standard window](https://developers.facebook.com/docs/messenger-platform/send-messages/)
- [Meta maintained Instagram messaging examples](https://github.com/fbsamples/messenger-platform-samples/blob/main/postman/instagram-platform-api.postman_collection.json)
- [Instagram messaging changelog](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog)

## Images

Incoming image bytes are fetched only from allowed official HTTPS media hosts with size, format, expiry and room-permission checks. An inbound download failure is reported as an attachment failure; it does not establish that outbound images are unsupported.

Image generation requires a configured receiving-account client, enabled platform, media storage, an HTTPS public media base URL, an explicitly declared `INSTAGRAM_IMAGES_VERIFIED=true`, and an open response window. The declaration is an operator setting, not evidence of a completed live test. Unsupported destinations are rejected before any paid image request. Eligibility is checked again after generation so a late result cannot create a file or be sent after support is withdrawn.

Outbound images use a short-lived, scoped URL and the official image attachment payload. Cancelling during an HTTP send aborts the request and revokes its pending URL; successful chunks are not resent. A request already accepted by Meta cannot be recalled by NHS, so an interrupted request remains unconfirmed rather than being retried automatically. Actual Meta download timing and account image permissions require a designated live test.

## Diagnostics

The owner's Operations page offers three distinct views: passive configuration, an isolated synthetic round trip, and an explicitly allowed account read. Account read makes at most two GET requests: configured account identity, then conversation IDs with `limit=1`. It retains neither conversation IDs nor message bodies. A successful conversation read verifies that operation only; it does not enumerate all token scopes, prove app review status, prove webhook routing, or prove text/image sending. Authentication mismatch stops the second read. Failures expose a category rather than provider response bodies or tokens. Changing account credentials marks prior in-process results as stale; restarting clears those diagnostic results.

`npm run instagram:check` runs the same mock service by default. `--live` additionally requires `INSTAGRAM_LIVE_TEST=true` and configured credentials and performs the read-only checks. Actual test sending remains a separate `--send` action requiring a designated `INSTAGRAM_TEST_RECIPIENT`, a matching fresh `--inbound=MESSAGE_ID`, and an exclusive data lock. A send API acknowledgement and an inbound webhook observation still do not prove that the recipient viewed the answer. Real checks are never run by CI.
