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
