# Provider contracts

Text providers use separate keys and explicit model IDs. Mock is the default.
Requests use local, permission-filtered context; remote conversation references
are not retained. HTTP errors are reduced to categories without logging bodies.

Protocol references: [OpenAI Responses](https://developers.openai.com/api/docs/guides/text),
[Gemini generateContent](https://ai.google.dev/api/generate-content),
[OpenRouter Chat](https://openrouter.ai/docs/api-reference/chat-completion).
Contract tests inject HTTP responses; live credentials and billing are separate checks.
