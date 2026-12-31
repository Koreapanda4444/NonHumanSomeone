# Optional voice

Voice is off by default. Install FFmpeg on the server, then configure
VOICE_ENABLED=true and separate STT_API_KEY, STT_MODEL, TTS_API_KEY, TTS_MODEL and
TTS_VOICE settings. Models and preset voices are explicit, never guessed. No voice
cloning is offered. Transcription uses the file transcription endpoint. New speech
output uses the OpenAI Realtime WebSocket protocol rather than a deprecated TTS
endpoint. Verify the configured model and preset with your account before use.

[Transcription](https://developers.openai.com/api/docs/guides/speech-to-text) ·
[Speech generation](https://developers.openai.com/api/docs/guides/text-to-speech)

Web recording starts only on a microphone button click and shows recording,
stop, cancel and transcription states. Transcripts enter the draft; the user
reviews and sends them. Playback is labeled AI voice and can be stopped.

Uploads are limited to 5 MiB and decoded in memory. FFmpeg limits decoded PCM to
60 seconds and the decode process to 10 seconds, independently of browser claims.
Default daily recognition and synthesis budget is 600 audio seconds. Raw recordings
and generated playback buffers are not retained as media or conversation history.
Usage contains duration and result category only. A text message is stored only
when sent through the normal conversation flow.

A mock provider or a WAV fixture does not verify a real microphone, audio device,
model access, network speech quality or Discord voice connectivity.

## Discord voice

Explicitly allow DISCORD_ALLOWED_VOICE_CHANNELS and enable GuildVoiceStates.
A designated administrator in that channel uses !voice start. Each current
participant then uses !voice consent in the allowed text channel. The bot joins
and receives audio only after unanimous consent. Start, pause and stop states are
announced in that text channel. !voice stop stops capture and playback immediately.
Any membership change pauses capture, discards buffered audio and aborts pending
speech. A new participant must consent before listening resumes. Sessions and
consents are not restored automatically after a process restart.

Utterances are bounded, transcribed and queued in speaker order. Replies use the
same engine and a validated AI speech provider. PCM and Opus buffers are not saved.
Discord speech reception depends on the voice library's receive implementation;
its maintainers note that reception is not documented by Discord and stable
support is not guaranteed. Real account, DAVE, device and channel behavior must
therefore be tested on the designated private server before use.

[Voice library contract](https://discord.js.org/docs/packages/voice/main) ·
[Connection lifecycle](https://discordjs.guide/voice/voice-connections)

Character revisions can choose a supported preset through
`presentation.defaultVoice`; blank inherits the configured server voice.
SpeechService validates the provider's preset list before reserving audio usage.
Unsupported choices retain the text answer; Discord voice announces the text
fallback and Web returns a clear fallback notice. No custom voice cloning is
introduced. Preset selection is sent on each independent Realtime response.
The built-in list follows the [Realtime conversation voice options](https://developers.openai.com/api/docs/guides/realtime-conversations).
Live audio quality and account availability require separate verification.

Character avatars reference existing media rather than public URLs. The avatar
endpoint rechecks the viewer's file permissions and expiry on every request.
Deleted or inaccessible assets return the initial-letter display, including
older revisions; choosing a profile asset never makes a private room file public.
