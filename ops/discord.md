# Discord activation and rollback

Use a separate application and bot token for the first test. Leave the existing
bot and its data untouched. Do not enable both consumers for the same production
channel. Start with TEXT_PROVIDER=mock and a separate DATA_DIR.

Set DISCORD_ENABLED=true, DISCORD_BOT_TOKEN, DISCORD_ALLOWED_GUILDS,
DISCORD_ALLOWED_CHANNELS, DISCORD_ALLOWED_DM_USERS and DISCORD_ADMINS or
DISCORD_ADMIN_ROLES. Empty target lists deny access; empty admin lists deny changes.
Enable the Message Content intent in the Discord developer portal. Grant only
view, send, read history and optional reaction/attachment permissions in the test
channel. Thread permissions are separate. See the official
[Gateway](https://docs.discord.com/developers/events/gateway) and
[Message](https://docs.discord.com/developers/resources/message) contracts.

Run npm test for synthetic DM, channel, thread, role, link and delivery checks.
For an authorized live trial, start the app and send a DM, a channel mention and
an unmentioned message. Check !status, !server off/on and an unauthorized command.
Issue a link in Web, verify !link CODE in DM, and confirm the exact account in Web.
Verify no memory is shared until one specific grant is enabled. Revoke it while
a reply is pending; the pending reply must not be delivered.

If slash commands are needed, explicitly run npm run discord:register with
DISCORD_REGISTER_COMMANDS=true and only the designated test guilds. This changes
the test application's guild commands. Registration is never automatic at startup.

Record the tested app, scopes, commands, delivery IDs and outcomes in a private
operator record. Never commit tokens, real account IDs or message bodies.
Without a live test account, report live round trips as unverified.

Stop with SIGTERM, disable DISCORD_ENABLED and reconcile unknown deliveries
before another start. Re-enable the old bot only after the new consumer has stopped.

Consecutive inputs from the same sender, receiving bot, room, thread and reply
reference are grouped for 1.5 seconds. A direct mention or bot-reply signal in
any member of the group is retained. All native message IDs are recorded for
persistent duplicate suppression; replacing the in-memory buffer does not make
those messages eligible for another reply.

An image proposal accepts a clear yes/no from its original sender in the same
room and character segment for two minutes. It is consumed once. Other senders,
uncertain answers, cancelled proposals and expired confirmations do not call the
image provider. The same engine rule applies to Instagram replies.

`!status`, model instructions, room settings and Operations use the same resolved
style: character defaults, then global defaults, server settings, then room
overrides. Image enablement requires the global switch, server and room permission,
and a configured provider. `!image on` changes the server switch and reports if a
higher-level switch or missing provider still prevents generation.

## Participation mode commands

`!mode` reports the resolved mode and its source. An owner or designated scope
administrator can use `!mode MENTION`, `!mode CONVERSATION`, `!mode AUTO`,
`!mode ALWAYS` or `!mode OFF`; `!mode inherit` removes the current override.
`!mode server MODE` changes the server default and `!mode server inherit` clears
it. Slash `mode` uses the same handler and arguments. Command registration stays
an explicit operator action.

A thread falls back to its parent channel, then the server. Upper OFF, server
pause, platform pause and allowlists cannot be bypassed by a lower override.
Existing rooms without a mode remain LEGACY until explicitly changed.

OFF suppresses ordinary replies and reactions while authorized management
commands remain available. MENTION accepts structured mentions of the receiving
bot and replies whose referenced author is that bot. Display names, aliases,
quoted names and mentions of another bot are not direct-call signals. Explicit
image confirmations are scoped continuations of a delivered proposal.

The adapter reads SDK mention IDs and fetched reply-author IDs. References:
[Discord message object](https://docs.discord.com/developers/resources/message)
and [discord.js MessageMentions](https://discord.js.org/docs/packages/discord.js/main/MessageMentions%3AClass).

CONVERSATION starts with an actual mention or bot reply. Within its initial
90-second window it accepts related follow-up questions from that speaker, or a
short answer to the bot's question. Another person's laughter, a reply addressed
to a human, a name alone and an explicit topic change do not create a reply.
Only human input renews the window; generated output and regeneration do not.

`!mode timeout 1..600` sets the current room's follow-up window in seconds;
`!mode timeout inherit` returns to the parent/server value or the 90-second default.
Changing timing does not enable a legacy room. Sessions end at the exact expiry
boundary, explicit goodbye, character or mode change, shutdown and restart.
Regeneration and a slow bot response never renew the last human-input timestamp.

Newly created allowlisted DMs default to ALWAYS; newly created server channels
default to CONVERSATION. These are fallback defaults, so later server/channel
inheritance still applies. Existing unset rooms stay LEGACY. ALWAYS handles each
valid human burst once, using a reaction for simple acknowledgements. Commands,
duplicates, the bot's own identity, other bots and Discord system events are
excluded from ordinary generation. AUTO is never enabled as a new-room default.

`!participation off` disables automatic participation for the sender in this room;
`on`, `inherit` and optional `room|guild|global` scopes are also supported. It does
not require administrator rights because it changes only the authenticated sender.
Higher personal refusals cannot be bypassed by a room grant. Direct requests are
still handled under the room's mode and upper stops. Web account/room settings
provide the same personal room switch. Revocation is checked again before a
pending automatic answer is sent and preserved in the private recovery journal.

AUTO uses a local deterministic evaluator by default. Interests, continuity,
initiative, recent speaking and channel density contribute to its score; names
never add relevance. Uncertain local results stay silent. An optional evaluator
port remains available behind the same authorization checks. Enabling a channel mode never creates permission for
other rooms, disallowed identities or an opted-out user.

Local decisions distinguish IGNORE, REACT, SHORT_REPLY, REPLY, FOLLOW_UP and JOIN.
Reactions bypass text and image generation. A short reply uses a bounded short
output budget, while direct replies preserve explicit style and length settings.
FOLLOW_UP stays on the current topic; JOIN contributes to an allowed open topic.
These are selected behaviors, not extra generation passes or scheduled messages.

AUTO reserves capacity before generation across concurrent rooms. Defaults are
one text contribution per ten minutes, six contributions per room/hour, thirty
per server/hour and one consecutive text contribution to the same speaker.
Another human or direct exchange resets the consecutive streak. Reactions count
toward hourly caps but do not incur a text cooldown. Unknown delivery remains
counted after restart. Released failed work frees capacity; duplicate inputs and
bot-only events cannot reserve it.

`!mode limits` shows effective values. Authorized administrators can use
`!mode limits <cooldownSeconds> <roomHourly> <guildHourly> [maxConsecutive]`
to change the server-wide default and ceiling. Room overrides may only tighten
these values. Explicit bot requests bypass autonomous limits, while mode stops,
allowlists and permissions continue to apply.
