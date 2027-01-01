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
