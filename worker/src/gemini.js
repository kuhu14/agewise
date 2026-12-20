// Asks Google Gemini through the Gemini API (generateContent). Used by the AWS
// Lambda (aws.js) when AI_PROVIDER is "gemini". The API key comes from Google AI
// Studio and is kept in SSM Parameter Store; it never reaches the browser.
// On Gemini's free tier, requests are limited per minute and per day, and Google
// may use them to improve its products.
import { AiError } from "./chat.js";
import { costUsd, GEMINI_PRICE } from "./limits.js";

export const DEFAULT_MODEL = "gemini-flash-latest"; // Google's alias for its current Flash model
const MAX_TOKENS = 4096; // includes the model's thinking; answers are short
const API = "https://generativelanguage.googleapis.com/v1beta/models";

export function askGemini({ apiKey, model = DEFAULT_MODEL, timeoutMs, fetchFn = fetch }) {
  return async ({ system, data, messages }) => {
    let r, d;
    try {
      r = await fetchFn(`${API}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }, { text: data }] },
          contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
          generationConfig: { maxOutputTokens: MAX_TOKENS, temperature: 0.2 },
        }),
        signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
      });
      d = await r.json().catch(() => ({}));
    } catch (error) {
      console.error("Gemini error:", error?.name, error?.message);
      if (error?.name === "TimeoutError" || error?.name === "AbortError") throw new AiError(504, "The AI took too long to answer. Please try again.");
      throw new AiError(502, "The AI could not be reached. Please try again.");
    }
    if (!r.ok) {
      const reason = d?.error?.status || "", detail = d?.error?.message || "";
      console.error("Gemini error:", r.status, reason, detail.slice(0, 300));
      if (r.status === 429) throw new AiError(503, "The AI chat has reached its usage limit for now. Please try again later.");
      if (r.status === 401 || r.status === 403 || /API key/i.test(detail)) throw new AiError(500, "The AI chat is not set up correctly.");
      if (r.status === 404) throw new AiError(500, "The AI chat is not set up correctly.");
      if (r.status >= 500) throw new AiError(503, "The AI is busy. Please try again in a minute.");
      throw new AiError(502, "The AI could not answer just now. Please try again.");
    }
    const c = d.candidates?.[0];
    const u = d.usageMetadata || {};
    const usd = costUsd({ input_tokens: u.promptTokenCount, output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) }, GEMINI_PRICE);
    const blocked = !!d.promptFeedback?.blockReason || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(c?.finishReason);
    return {
      text: (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join(""),
      usd,
      refused: blocked,
      truncated: c?.finishReason === "MAX_TOKENS",
    };
  };
}
