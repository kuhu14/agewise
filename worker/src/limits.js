// Request checks and cost accounting for the chat proxy. Pure functions.

export const MAX_QUESTION_CHARS = 500;
export const MAX_ANSWER_CHARS = 4000; // per earlier answer sent back as history
export const MAX_TURNS = 6;           // most recent messages kept (3 questions + 3 answers)

// US dollars per million tokens, set at or above the real rates so the cap errs
// on the safe side.
// Claude Opus 5.5 and its fallback model (Cloudflare version).
export const CLAUDE_PRICE = { input: 5, cacheWrite: 6.25, cacheRead: 0.5, output: 25 };
// Amazon Nova Lite on Bedrock (AWS version). AWS lists about $0.06 in and $0.24 out;
// these allow for regional differences.
export const NOVA_PRICE = { input: 0.2, cacheWrite: 0.2, cacheRead: 0.05, output: 0.8 };
// Gemini Flash (AWS version, AI_PROVIDER=gemini). Free on the free tier; these are
// set above paid Flash rates so the daily cap also limits how many questions are asked.
export const GEMINI_PRICE = { input: 0.5, cacheWrite: 0.5, cacheRead: 0.13, output: 3 };

// Returns the cleaned message list, or a string describing what is wrong.
export function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return "No question was sent.";
  const recent = messages.slice(-MAX_TURNS);
  if (!recent[0] || recent[0].role !== "user") recent.shift();
  const out = [];
  for (let i = 0; i < recent.length; i++) {
    const m = recent[i];
    const want = i % 2 === 0 ? "user" : "assistant";
    if (!m || m.role !== want || typeof m.content !== "string") return "The conversation is not in the expected format.";
    const text = m.content.trim();
    if (!text) return "Empty messages are not allowed.";
    if (want === "user" && text.length > MAX_QUESTION_CHARS) return `Please keep questions under ${MAX_QUESTION_CHARS} characters.`;
    out.push({ role: want, content: want === "assistant" ? text.slice(0, MAX_ANSWER_CHARS) : text });
  }
  if (out.length === 0 || out[out.length - 1].role !== "user") return "The last message must be a question.";
  return out;
}

// usage uses Anthropic's field names; bedrock.js converts Bedrock's to match.
export function costUsd(u, price = CLAUDE_PRICE) {
  return ((u.input_tokens || 0) * price.input + (u.cache_creation_input_tokens || 0) * price.cacheWrite
    + (u.cache_read_input_tokens || 0) * price.cacheRead + (u.output_tokens || 0) * price.output) / 1e6;
}
