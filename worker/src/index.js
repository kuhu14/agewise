// Cloudflare Worker: the dashboard's "Ask the data" chat sends questions here,
// and this Worker asks Claude. The Anthropic API key stays in the Worker as a
// secret (ANTHROPIC_API_KEY) and never reaches the browser.
//
// Limits:
//   - a daily spend cap across all visitors (DAILY_BUDGET_USD, UTC days)
//   - a daily question limit per visitor (PER_VISITOR_DAILY_QUESTIONS)
//   - short questions, a short history and a capped reply length
// Spend is counted from each reply's token usage at conservative prices, so the
// real bill is at or below the cap. Counters live in Workers KV, which is
// eventually consistent: under a burst of simultaneous questions the cap can be
// overshot by a few questions. Set a spend limit in the Anthropic Console too.

import Anthropic from "@anthropic-ai/sdk";
import { computeModel, buildDataText, SYSTEM_PROMPT } from "./context.js";
import { validateMessages, costUsd } from "./limits.js";

const MODEL = "claude-opus-5-5";
const MAX_TOKENS = 2000;          // reply plus thinking; answers are short
const DATA_TTL_MS = 6 * 3600 * 1000;

let dataCache = null; // { text, loadedAt }

async function loadData(env) {
  if (dataCache && Date.now() - dataCache.loadedAt < DATA_TTL_MS) return dataCache.text;
  const base = env.DATA_BASE_URL.replace(/\/$/, "");
  const get = async (p) => {
    const r = await fetch(`${base}/${p}`, { cf: { cacheTtl: 3600 } });
    if (!r.ok) throw new Error(`Could not load ${p}: HTTP ${r.status}`);
    return r.json();
  };
  const [w, l, f] = await Promise.all([
    get("data/women_by_age.json"), get("data/age_likelihood.json"), get("data/country_factors.json"),
  ]);
  const text = buildDataText(computeModel(w.rows, l, f), w.fetched);
  dataCache = { text, loadedAt: Date.now() };
  return text;
}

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

async function visitorKey(request, day) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day}:${ip}`));
  const hex = [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `visitor:${day}:${hex}`; // the IP itself is never stored
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(env, request.headers.get("Origin") || "");
    if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (!cors) return json({ error: "This page is not allowed to use the chat." }, 403, {});
    if (request.method !== "POST") return json({ error: "Use POST." }, 405, cors);

    let body;
    try { body = await request.json(); } catch { return json({ error: "The request was not valid JSON." }, 400, cors); }
    const messages = validateMessages(body && body.messages);
    if (typeof messages === "string") return json({ error: messages }, 400, cors);

    const day = new Date().toISOString().slice(0, 10);
    const spendKey = `spend:${day}`;
    const vKey = await visitorKey(request, day);
    const [spentRaw, askedRaw] = await Promise.all([env.CHAT_KV.get(spendKey), env.CHAT_KV.get(vKey)]);
    const spent = parseFloat(spentRaw || "0"), asked = parseInt(askedRaw || "0", 10);
    if (spent >= parseFloat(env.DAILY_BUDGET_USD)) {
      return json({ error: "The AI chat has reached today's limit. It resets at midnight UTC.", limit: "daily" }, 429, cors);
    }
    if (asked >= parseInt(env.PER_VISITOR_DAILY_QUESTIONS, 10)) {
      return json({ error: "You've reached today's question limit for the AI chat. It resets at midnight UTC.", limit: "visitor" }, 429, cors);
    }

    let dataText;
    try { dataText = await loadData(env); } catch (e) {
      return json({ error: "The dashboard data could not be loaded right now." }, 503, cors);
    }

    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    let response;
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [
          { type: "text", text: SYSTEM_PROMPT },
          { type: "text", text: dataText, cache_control: { type: "ephemeral" } },
        ],
        messages,
      });
    } catch (error) {
      if (error instanceof Anthropic.RateLimitError) return json({ error: "The AI is busy. Please try again in a minute." }, 503, cors);
      if (error instanceof Anthropic.AuthenticationError) return json({ error: "The AI chat is not set up correctly." }, 500, cors);
      if (error instanceof Anthropic.APIError) return json({ error: "The AI could not answer just now. Please try again." }, 502, cors);
      return json({ error: "The AI could not be reached. Please try again." }, 502, cors);
    }

    const cost = costUsd(response.usage || {});
    await Promise.all([
      env.CHAT_KV.put(spendKey, String(spent + cost), { expirationTtl: 3 * 86400 }),
      env.CHAT_KV.put(vKey, String(asked + 1), { expirationTtl: 2 * 86400 }),
    ]);

    if (response.stop_reason === "refusal") {
      return json({ answer: "I can't help with that one. Ask me about the dashboard's countries, age groups or trends." }, 200, cors);
    }
    const answer = response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    if (!answer) return json({ error: "The AI gave an empty answer. Please try rephrasing." }, 502, cors);
    return json({ answer: response.stop_reason === "max_tokens" ? `${answer}…` : answer }, 200, cors);
  },
};
