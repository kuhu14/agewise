// Asks Claude through the Anthropic API. Used by the Cloudflare Worker (index.js).
import Anthropic from "@anthropic-ai/sdk";
import { AiError } from "./chat.js";
import { costUsd, CLAUDE_PRICE } from "./limits.js";

const MODEL = "claude-opus-5-5";
const MAX_TOKENS = 2000; // reply plus thinking; answers are short

export function askClaude({ apiKey, timeoutMs }) {
  const client = new Anthropic({ apiKey, ...(timeoutMs ? { timeout: timeoutMs, maxRetries: 0 } : {}) });
  return async ({ system, data, messages }) => {
    let response;
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [
          { type: "text", text: system },
          { type: "text", text: data, cache_control: { type: "ephemeral" } },
        ],
        messages,
      });
    } catch (error) {
      if (error instanceof Anthropic.RateLimitError) throw new AiError(503, "The AI is busy. Please try again in a minute.");
      if (error instanceof Anthropic.AuthenticationError) throw new AiError(500, "The AI chat is not set up correctly.");
      if (error instanceof Anthropic.APIError) throw new AiError(502, "The AI could not answer just now. Please try again.");
      throw new AiError(502, "The AI could not be reached. Please try again.");
    }
    return {
      text: response.content.filter((b) => b.type === "text").map((b) => b.text).join(""),
      usd: costUsd(response.usage || {}, CLAUDE_PRICE),
      refused: response.stop_reason === "refusal",
      truncated: response.stop_reason === "max_tokens",
    };
  };
}
