# Platform runtime and reconnection

Use **운영 상태** to stop one platform or choose **연결 다시 시도 · 1초 후**. The reconnect endpoint accepts a delay from 0 to 30,000 milliseconds and requires the Web owner role. A delay is cancellable by another stop/reconnect or shutdown. Missing configuration is shown as `unconfigured`; a successful local configuration check is not a live account test.

Platform changes invalidate only that platform's rooms, active/queued responses, conversation sessions and queued delivery actions. They do not change the global account/memory permission version or cancel another platform's requests. Old accepted event IDs remain deduplicated. Stopping releases input buffers, typing timers, subscriptions, media fetches and pending model signals. A startup completing after it was cancelled is immediately closed, and repeated close requests share the same cleanup.

Discord gateway disconnects stop the old adapter's work and voice sessions. A resumed gateway uses a fresh adapter with the same engine and durable inbox/outbox; listeners are not registered a second time. A late SDK login is destroyed after cancellation. Starting voice again still requires the designated channel and participant consent. Network/SDK behavior is covered by synthetic lifecycle tests; real gateway and voice reconnection require a designated account test.

Instagram adapters are replaced on restart. Received/processing receipts stopped by an operator are retained as failed with `platform_stop` and are not automatically answered as a backlog. Fresh messages are processed by the new adapter. Concurrent drains and duplicate in-flight media requests share their existing work. The webhook remains unavailable while the platform is stopped. Unsolicited scheduled Instagram sending remains disabled.

Cancellation cannot recall a request already accepted by an external API. Confirmed pieces keep their remote IDs; interrupted or uncertain sends are not automatically replayed. During service shutdown, input admission closes and platform cancellation begins before pending work is drained and storage is closed.

## Discord character and management scope

A guild character is the default; a channel override applies to its threads, and an explicit thread override remains independent. Removing a parent override preserves an explicit child character and its conversation segment. Native voice utterances resolve the same guild/voice-channel assignment before transcription and response processing. Identity changes open a separate character segment.

The NHS Web operator can change a Discord guild room's character through Web; this writes the shared channel assignment, so the next native event retains the choice. In Web, management of Discord guild rooms requires the NHS operator role and existing room membership. The first stored speaker is not thereby a Discord administrator. Delegated native user/role capabilities are checked through Discord commands using the current platform roles; Web does not trust a historical role cache. Personal conversation preferences and automatic-participation refusals remain available to the participant independently of management rights. Personal DM and ordinary Web-room ownership rules retain their existing scope.
