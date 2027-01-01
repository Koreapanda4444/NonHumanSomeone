# Provider contracts

Text providers use separate keys and explicit model IDs. Mock is the default.
Requests use local, permission-filtered context; remote conversation references
are not retained. HTTP errors are reduced to categories without logging bodies.

Protocol references: [OpenAI Responses](https://developers.openai.com/api/docs/guides/text),
[Gemini generateContent](https://ai.google.dev/api/generate-content),
[OpenRouter Chat](https://openrouter.ai/docs/api-reference/chat-completion).
Contract tests inject HTTP responses; live credentials and billing are separate checks.

Image generation is configured independently at `/api/v1/admin/images`.
Credentials remain in server environment settings. The capability list currently
exposes PNG at 1024×1024 for the OpenAI image adapter and provider-native output
for Gemini. Unsupported format and size selections are rejected before a request.
`TEXT_VISION=false` is the default; enable it only for a selected text model whose
image-input support has been confirmed. Provider diagnostics and mock contract
tests are separate from actual generation and platform account tests.

Ollama uses a credential-free loopback endpoint and installed local models only.
The explicit status operation reads `/api/tags`; it does not run an inference or
pull a model. Selection rejects cloud model markers and models not present in
the local list. See [Ollama Chat](https://docs.ollama.com/api/chat) and
[model listing](https://docs.ollama.com/api/tags). Actual local inference remains
a separate check when Ollama is installed.

The OpenAI-compatible text adapter uses `COMPATIBLE_ENDPOINT`, `COMPATIBLE_MODEL`
and `COMPATIBLE_API_KEY`. It never falls back to the OpenAI provider's key. Its
Chat Completions protocol supports normal JSON responses and explicit SSE mode;
image, speech and image-understanding features are unsupported. SSE output must
include a completion reason and `[DONE]`; an interrupted stream is not a complete
answer and is not replayed automatically. The adapter consumes real provider
deltas; checked browser streaming is handled separately by the engine. See the
[Chat Completions stream contract](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events).

With compatible SSE mode enabled, ordinary text conversations now consume real
provider deltas through the governed task route. The current policy, Korean
sentence, repetition and composition checks require the full answer, so Web
shows a labelled receive/check progress counter and releases only the complete
checked body. This is buffered provider streaming; there is no simulated typing
and no promise of token-by-token public output. Other adapters retain their
normal response path until they advertise an implemented streaming capability.
Provider event IDs, when supplied, and internal chunk sequences reject conflicting
replays; identical repeated words with different sequences remain intact. Streams
without a completion marker fail closed. Cancel, lost permission or a started
stream failure cannot trigger an alternate provider or automatic replay. Browser
reconnection restores status and the checked result from the existing turn ID.
