# LINE AI Webhook

A minimal Node.js server that connects LINE Messaging API to an OpenAI-compatible LLM API,
replacing a Make.com automation that was flaky due to LINE's strict 1-second
response timeout.

## How it works

```
LINE user sends message
  → LINE POSTs to /webhook
      → Server returns 200 immediately          ← fixes the timeout issue
      → Verifies LINE signature
      → Calls LLM API asynchronously
      → Sends reply via LINE reply API
```

## Setup

### 1. Clone and install

```bash
git clone <your-repo>
cd line-ai-webhook
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
# Edit .env with your keys
```

You need:
- `LINE_CHANNEL_SECRET` — from LINE Developers Console → channel → Basic settings
- `LINE_CHANNEL_ACCESS_TOKEN` — from LINE Developers Console → channel → Messaging API
- `LLM_API_KEY` — from your LLM provider (OpenAI-compatible API)
- Optional `LLM_BASE_URL` — defaults to `https://api.openai.com/v1`
- Optional `LLM_MODEL` — defaults to `gpt-4o-mini`
- Optional `LLM_MAX_TOKENS` — defaults to `300`
- Optional auth mode: `LLM_AUTH_MODE` (`bearer` default, or `api-key`)
- Optional API key header name: `LLM_API_KEY_HEADER_NAME` (used when `LLM_AUTH_MODE=api-key`, default `api-key`)
- Optional OpenAI headers: `OPENAI_ORGANIZATION`, `OPENAI_PROJECT`
- Optional OpenRouter headers: `OPENROUTER_HTTP_REFERER`, `OPENROUTER_X_TITLE`
- Optional generic headers: `LLM_EXTRA_HEADERS_JSON` (JSON object of header/value)

### 3. Deploy

**Railway (recommended — simplest)**
```bash
# Install Railway CLI
npm install -g @railway/cli
railway login
railway init
railway up
# Set env vars in Railway dashboard or:
railway variables set LINE_CHANNEL_SECRET=xxx LINE_CHANNEL_ACCESS_TOKEN=xxx LLM_API_KEY=xxx
```

**Render**
1. Connect your GitHub repo in the Render dashboard
2. Set env vars under Environment
3. Start command: `node server.js`

**Local testing with ngrok**
```bash
npm run dev
# In another terminal:
npx ngrok http 3000
# Use the ngrok HTTPS URL as your LINE webhook URL
```

### 4. Configure LINE webhook

In LINE Developers Console → your channel → Messaging API:
- Webhook URL: `https://your-deployed-url.com/webhook`
- Use webhook: ON
- Auto-reply messages: OFF (otherwise LINE sends its own replies too)

## Changing the AI persona

Set the `PERSONA_PROMPT` environment variable — no code changes needed.

## Notes

- The server uses OpenAI-compatible `POST /chat/completions` by default.
- Configure provider + model via env vars (`LLM_BASE_URL`, `LLM_MODEL`) without code changes.
- Auth header is configurable:
  - `LLM_AUTH_MODE=bearer` → sends `Authorization: Bearer <LLM_API_KEY>`
  - `LLM_AUTH_MODE=api-key` → sends `<LLM_API_KEY_HEADER_NAME>: <LLM_API_KEY>`
- Optional provider-specific headers are supported:
  - OpenAI: `OpenAI-Organization`, `OpenAI-Project`
  - OpenRouter: `HTTP-Referer`, `X-Title`
  - Any provider: pass custom headers via `LLM_EXTRA_HEADERS_JSON`
- LINE reply tokens expire after ~1 minute, so keep your server close to
  LINE's servers (US or Asia regions both work fine).

### Example: API key header mode

For providers/gateways that require an `api-key` style header:

```bash
LLM_API_KEY=your-secret
LLM_AUTH_MODE=api-key
LLM_API_KEY_HEADER_NAME=api-key
```
