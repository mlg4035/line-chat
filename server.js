// server.js — LINE AI Webhook Server (OpenAI-compatible LLM APIs)
//
// Key fix: LINE requires HTTP 200 within ~1 second. This server returns 200
// immediately, then handles the AI call and reply asynchronously — eliminating
// the timeout-induced retries that made the Make.com flow flaky.

import 'dotenv/config';
import express from "express";
import crypto from "crypto";

const app = express();

// ── Config (set these as environment variables) ──────────────────────────────
const LINE_CHANNEL_SECRET = process.env.LINE_CHANNEL_SECRET;
const LINE_CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;
const LLM_API_KEY = process.env.LLM_API_KEY;
const LLM_BASE_URL = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(
  /\/$/,
  ""
);
const LLM_MODEL = process.env.LLM_MODEL || "gpt-4o-mini";
const LLM_MAX_TOKENS = Number(process.env.LLM_MAX_TOKENS || 300);
const LLM_AUTH_MODE = (process.env.LLM_AUTH_MODE || "bearer").toLowerCase();
const LLM_API_KEY_HEADER_NAME = process.env.LLM_API_KEY_HEADER_NAME || "api-key";
const OPENAI_ORGANIZATION = process.env.OPENAI_ORGANIZATION;
const OPENAI_PROJECT = process.env.OPENAI_PROJECT;
const OPENROUTER_HTTP_REFERER = process.env.OPENROUTER_HTTP_REFERER;
const OPENROUTER_X_TITLE = process.env.OPENROUTER_X_TITLE;
const LLM_EXTRA_HEADERS_JSON = process.env.LLM_EXTRA_HEADERS_JSON;

// The persona prompt from your original Make.com scenario.
// Override via env var to change the persona without redeploying.
const PERSONA_PROMPT =
  process.env.PERSONA_PROMPT ||
  "Write a pithy, inspiring response of up to 3 sentences as if you are Sage-Mind AI. " +
  "Always reply in the language of the message you receive. Never add quotation marks.";
const ACTIVE_LLM_AUTH_MODE = resolveLlmAuthMode();

// ── Middleware ────────────────────────────────────────────────────────────────
// We need the raw body bytes to verify LINE's HMAC signature before parsing.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// ── Routes ────────────────────────────────────────────────────────────────────
app.get("/", (_req, res) => res.send("LINE AI Webhook — running ✓"));

app.post("/webhook", (req, res) => {
  // ① Return 200 immediately — this is the most important fix.
  //    LINE gives you ~1 second; the AI call takes 2–5s, so we can't block here.
  res.sendStatus(200);

  // ② Verify the request actually came from LINE.
  if (!verifyLineSignature(req.rawBody, req.headers["x-line-signature"])) {
    console.warn("Rejected webhook: invalid LINE signature");
    return;
  }

  const events = req.body?.events ?? [];

  // ③ Process each event asynchronously (fire-and-forget from LINE's perspective).
  for (const event of events) {
    handleEvent(event).catch((err) =>
      console.error("Error handling event:", err)
    );
  }
});

// ── Event handler ─────────────────────────────────────────────────────────────
async function handleEvent(event) {
  // Only handle incoming text messages; ignore follows, joins, etc.
  if (event.type !== "message" || event.message?.type !== "text") return;

  const userText = event.message.text;
  const replyToken = event.replyToken;

  const aiReply = await getAIReply(userText);
  await sendLineReply(replyToken, aiReply);
}

// ── AI call ───────────────────────────────────────────────────────────────────
async function getAIReply(userMessage) {
  const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildLlmHeaders(),
    body: JSON.stringify({
      model: LLM_MODEL,
      max_tokens: LLM_MAX_TOKENS,
      messages: [
        { role: "system", content: PERSONA_PROMPT },
        { role: "user", content: userMessage },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`LLM API ${response.status}: ${body}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === "string" && content.trim()) {
    return content.trim();
  }

  // Some OpenAI-compatible providers return structured content arrays.
  if (Array.isArray(content)) {
    const text = content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
    if (text) return text;
  }

  throw new Error("LLM API returned an unexpected response format.");
}

function buildLlmHeaders() {
  const headers = {
    "Content-Type": "application/json",
  };

  if (ACTIVE_LLM_AUTH_MODE === "api-key") {
    headers[LLM_API_KEY_HEADER_NAME] = LLM_API_KEY;
  } else {
    headers.Authorization = `Bearer ${LLM_API_KEY}`;
  }

  // OpenAI-specific optional headers
  if (OPENAI_ORGANIZATION) headers["OpenAI-Organization"] = OPENAI_ORGANIZATION;
  if (OPENAI_PROJECT) headers["OpenAI-Project"] = OPENAI_PROJECT;

  // OpenRouter-specific optional headers
  if (OPENROUTER_HTTP_REFERER) headers["HTTP-Referer"] = OPENROUTER_HTTP_REFERER;
  if (OPENROUTER_X_TITLE) headers["X-Title"] = OPENROUTER_X_TITLE;

  // Provider-specific escape hatch for any OpenAI-compatible gateway.
  if (LLM_EXTRA_HEADERS_JSON) {
    try {
      const parsed = JSON.parse(LLM_EXTRA_HEADERS_JSON);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === "string" && value.length > 0) {
            headers[key] = value;
          }
        }
      }
    } catch (_error) {
      console.warn(
        "Invalid LLM_EXTRA_HEADERS_JSON: expected a JSON object of string headers."
      );
    }
  }

  return headers;
}

function resolveLlmAuthMode() {
  if (LLM_AUTH_MODE === "api-key" || LLM_AUTH_MODE === "bearer") {
    return LLM_AUTH_MODE;
  }

  console.warn(
    `Unsupported LLM_AUTH_MODE "${LLM_AUTH_MODE}". Falling back to "bearer".`
  );
  return "bearer";
}

// ── LINE reply ────────────────────────────────────────────────────────────────
async function sendLineReply(replyToken, text) {
  const response = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [{ type: "text", text }],
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`LINE API ${response.status}: ${body}`);
  }
}

// ── Signature verification ────────────────────────────────────────────────────
function verifyLineSignature(rawBody, signature) {
  if (!LINE_CHANNEL_SECRET || !signature) return false;
  const expected = crypto
    .createHmac("SHA256", LINE_CHANNEL_SECRET)
    .update(rawBody)
    .digest("base64");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Webhook server listening on :${PORT}`);
  if (ACTIVE_LLM_AUTH_MODE === "api-key") {
    console.log(`LLM auth mode: api-key (header: ${LLM_API_KEY_HEADER_NAME})`);
  } else {
    console.log("LLM auth mode: bearer");
  }

  if (!LINE_CHANNEL_SECRET || !LINE_CHANNEL_ACCESS_TOKEN || !LLM_API_KEY) {
    console.warn(
      "⚠  One or more required env vars are missing. Set:\n" +
      "   LINE_CHANNEL_SECRET, LINE_CHANNEL_ACCESS_TOKEN, LLM_API_KEY"
    );
  }
});
