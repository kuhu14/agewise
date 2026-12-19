// Cloudflare Worker version of the chat proxy. The Anthropic API key is a Worker
// secret (ANTHROPIC_API_KEY) and never reaches the browser. Counters live in
// Workers KV, which is eventually consistent: under a burst of simultaneous
// questions the daily cap can be overshot by a few questions.
// The AWS version (aws.js) uses DynamoDB, whose counters are exact, and asks
// Amazon Nova on Bedrock instead of Claude.

import { handleChat, LIMIT_MESSAGES } from "./chat.js";
import { askClaude } from "./claude.js";

function corsHeaders(env, origin) {
  const allowed = env.ALLOWED_ORIGINS.split(",").map((s) => s.trim());
  return allowed.includes(origin)
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" }
    : null;
}

function json(body, status, cors) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors } });
}

function kvStore(kv) {
  return {
    async reserve(day, visitor, { budgetUsd, perVisitor }) {
      const vKey = `visitor:${day}:${visitor}`;
      const [spent, asked] = await Promise.all([kv.get(`spend:${day}`), kv.get(vKey)]);
      if (parseFloat(spent || "0") >= budgetUsd) return LIMIT_MESSAGES.daily;
      const n = parseInt(asked || "0", 10);
      if (n >= perVisitor) return LIMIT_MESSAGES.visitor;
      await kv.put(vKey, String(n + 1), { expirationTtl: 2 * 86400 });
      return null;
    },
    async addSpend(day, usd) {
      const key = `spend:${day}`;
      const spent = parseFloat((await kv.get(key)) || "0");
      await kv.put(key, String(spent + usd), { expirationTtl: 3 * 86400 });
    },
  };
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(env, request.headers.get("Origin") || "");
    if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (!cors) return json({ error: "This page is not allowed to use the chat." }, 403, {});
    if (request.method !== "POST") return json({ error: "Use POST." }, 405, cors);

    let body;
    try { body = await request.json(); } catch { return json({ error: "The request was not valid JSON." }, 400, cors); }
    const { status, body: out } = await handleChat({
      body,
      ip: request.headers.get("CF-Connecting-IP"),
      ask: askClaude({ apiKey: env.ANTHROPIC_API_KEY }),
      dataBaseUrl: env.DATA_BASE_URL,
      budgetUsd: parseFloat(env.DAILY_BUDGET_USD),
      perVisitor: parseInt(env.PER_VISITOR_DAILY_QUESTIONS, 10),
      store: kvStore(env.CHAT_KV),
    });
    return json(out, status, cors);
  },
};
