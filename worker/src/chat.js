// The chat proxy's core, shared by the Cloudflare Worker (index.js) and the AWS
// Lambda (aws.js). It validates the question, enforces the limits, asks Claude
// and returns { status, body }. Where counters are kept is up to the caller,
// through a `store` with two methods:
//
//   reserve(day, visitor, { budgetUsd, perVisitor }) -> null, or { error, limit }
//       Refuses if today's spend has reached the budget or this visitor has used
//       up today's questions; otherwise counts one question for the visitor.
//   addSpend(day, usd)
//       Adds the cost of an answer to today's spend.
//
// Spend is counted from each reply's token usage at conservative prices
// (limits.js), so the real bill is at or below the cap. Set a spend limit in the
// Anthropic Console as well.

import Anthropic from "@anthropic-ai/sdk";
import { computeModel, buildDataText, SYSTEM_PROMPT } from "./context.js";
import { validateMessages, costUsd } from "./limits.js";

const MODEL = "claude-opus-5-5";
const MAX_TOKENS = 2000; // reply plus thinking; answers are short
const DATA_TTL_MS = 6 * 3600 * 1000;

let dataCache = null; // { base, text, loadedAt }

async function loadData(base) {
  base = base.replace(/\/$/, "");
  if (dataCache && dataCache.base === base && Date.now() - dataCache.loadedAt < DATA_TTL_MS) return dataCache.text;
  const get = async (p) => {
    const r = await fetch(`${base}/${p}`);
    if (!r.ok) throw new Error(`Could not load ${p}: HTTP ${r.status}`);
    return r.json();
  };
  const [w, l, f, product] = await Promise.all([
    get("data/women_by_age.json"), get("data/age_likelihood.json"), get("data/country_factors.json"),
    get("data/product.json").catch(() => null), // optional: no file means neutral wording
  ]);
  const text = buildDataText(computeModel(w.rows, l, f), w.fetched, product);
  dataCache = { base, text, loadedAt: Date.now() };
  return text;
}

// The visitor's IP is hashed with the day, so raw addresses are never stored.
export async function visitorId(ip, day) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day}:${ip || "unknown"}`));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const reply = (status, body) => ({ status, body });

export async function handleChat({ body, ip, apiKey, dataBaseUrl, budgetUsd, perVisitor, store, timeoutMs }) {
  const messages = validateMessages(body && body.messages);
  if (typeof messages === "string") return reply(400, { error: messages });

  const day = new Date().toISOString().slice(0, 10);
  const refused = await store.reserve(day, await visitorId(ip, day), { budgetUsd, perVisitor });
  if (refused) return reply(429, refused);

  let dataText;
  try { dataText = await loadData(dataBaseUrl); } catch {
    return reply(503, { error: "The dashboard data could not be loaded right now." });
  }

  const client = new Anthropic({ apiKey, ...(timeoutMs ? { timeout: timeoutMs, maxRetries: 0 } : {}) });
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
    if (error instanceof Anthropic.RateLimitError) return reply(503, { error: "The AI is busy. Please try again in a minute." });
    if (error instanceof Anthropic.AuthenticationError) return reply(500, { error: "The AI chat is not set up correctly." });
    if (error instanceof Anthropic.APIError) return reply(502, { error: "The AI could not answer just now. Please try again." });
    return reply(502, { error: "The AI could not be reached. Please try again." });
  }

  await store.addSpend(day, costUsd(response.usage || {}));

  if (response.stop_reason === "refusal") {
    return reply(200, { answer: "I can't help with that one. Ask me about the dashboard's countries, age groups or trends." });
  }
  const answer = response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  if (!answer) return reply(502, { error: "The AI gave an empty answer. Please try rephrasing." });
  return reply(200, { answer: response.stop_reason === "max_tokens" ? `${answer}…` : answer });
}

export const LIMIT_MESSAGES = {
  daily: { error: "The AI chat has reached today's limit. It resets at midnight UTC.", limit: "daily" },
  visitor: { error: "You've reached today's question limit for the AI chat. It resets at midnight UTC.", limit: "visitor" },
};
