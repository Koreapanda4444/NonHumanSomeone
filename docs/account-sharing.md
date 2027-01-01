# Account linking and selected memory sharing

Open **계정 · 방 설정 → 계정 연결**, issue a Discord or Instagram code, and enter `!link CODE` in your own allowlisted DM. The code expires after five minutes. Return to the Web page and verify all three fields: platform, receiving bot/professional account ID, and your external platform user ID. Confirm the displayed identity to finish linking. A display name is never an identity proof.

Connecting an account adds no memory grant. Repeating proof for the same exact identity replaces its old active link without creating a second account or removing grants you already chose. Confirm and unlink retries are idempotent. Unlinking one user ID leaves other linked DMs in the same receiving account assigned to their own identity.

For an active account, open **공유 방향과 기억 관리**. The direction is **selected source memory → this account's personal DM**. Select a source conversation you can currently access, then choose individual approved facts you own. Candidate pages contain at most 20 facts. Character, expiry, validity, review and rating checks still apply at retrieval. A granted fact that is no longer readable is labelled unavailable without exposing its body; its grant can still be withdrawn. The reverse direction and conversation transcripts are never merged automatically. Public/group chats do not gain access to a private DM's facts by linking an account.

The same per-memory controls are available in **기억 검토 → 공유 대상**, where both receiving account and external user IDs identify the destination. The account card also lists current grants and their source conversation/character so you can review the direction before changing it.

Before unlinking, the dialog shows the selected account, active grants and related pending shared answers. Unlink disables that identity and all its grants; withdrawal invalidates derived DM context and pending delivery authorization. Model request deduplication stores hashes, not cached message bodies. An external provider may already have received an authorized request before withdrawal; its late result cannot become a new shared reply. Messages already delivered externally are not recalled.

## Find conversations across platforms

**플랫폼별 대화** groups only conversations you can access by stable character ID. Filter by platform, character, room kind, name and personal archive state, then open the actual room. Each card keeps its platform account, DM/group/thread, saved character revision and memory scope visible. Memory counts are metadata only: facts in the room and explicitly allowed facts from another scope are counted separately under that platform participant's current permission and rating checks. Linking accounts or matching display names does not combine transcripts.

Opening a Discord or Instagram room in Web is a local management view. Existing Web input in that room remains local: it does not send a Discord/Instagram message or extend Instagram's response window. Use the native bot/DM for external conversation. The Web view labels this destination explicitly. Native-platform memory grants and Web management context are separate checks; an external platform's grant count does not automatically grant the same context to a Web-origin management request.
