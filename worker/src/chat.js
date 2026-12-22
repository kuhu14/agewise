// The chat proxy's core, shared by the Cloudflare Worker (index.js) and the AWS
// Lambda (aws.js). It validates the question, enforces the limits, asks the AI
// model and returns { status, body }. The caller supplies two things:
//
// `ask({ system, data, messages })` -> { text, usd, refused, truncated }
//     Calls the AI model. claude.js (Anthropic, used on Cloudflare) and
//     bedrock.js (Amazon Nova on Bedrock, used on AWS) provide one each. On failure
//     it throws an AiError carrying the status and message to show.
//
// `store`, which keeps the counters:
//   reserve(day, visitor, { budgetUsd, perVisitor }) -> null, or { error, limit }
//       Refuses if today's spend has reached the budget or this visitor has used
//       up today's questions; otherwise counts one question for the visitor.
//   addSpend(day, usd)
//       Adds the cost of an answer to today's spend.
//
// Spend is counted from each reply's token usage at conservative prices, so the
// real bill is at or below the cap.

import { computeModel, buildDataText, SYSTEM_PROMPT } from "./context.js";
import { validateMessages } from "./limits.js";

const DATA_TTL_MS = 6 * 3600 * 1000;

export class AiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Rounds counts the AI copied exactly (110,576,998 or 412291) the way the dashboard shows
// them (111M, 412K). Numbers under 10,000, decimals and percentages are left alone, so
// years, ages and shares are unchanged.
export function roundNumbers(text) {
  return text.replace(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d{5,})(?![\d%]|[.,]\d)/g, (m) => {
    const n = Number(m.replace(/,/g, ""));
    if (n < 1e4) return m;
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e8) return Math.round(n / 1e6) + "M";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    return Math.round(n / 1e3) + "K";
  });
}

let dataCache = null; // { base, text, loadedAt }

async function loadData(base) {
  base = base.replace(/\/$/, "");
  if (dataCache && dataCache.base === base && Date.now() - dataCache.loadedAt < DATA_TTL_MS) return dataCache.text;
  const get = async (p) => {
    const r = await fetch(`${base}/${p}`);
    if (!r.ok) throw new Error(`Could not load ${p}: HTTP ${r.status}`);
    return r.json();
  };
  const [w, l, f, product, filters, states] = await Promise.all([
    get("data/women_by_age.json"), get("data/age_likelihood.json"), get("data/country_factors.json"),
    get("data/product.json").catch(() => null), // optional: no file means neutral wording
    get("data/buyer_filters.json").catch(() => null), // optional: no file means wearers only
    get("data/india_states.json").catch(() => null), // optional: no file means no state split
  ]);
  const text = buildDataText(computeModel(w.rows, l, f, filters, states), w.fetched, product);
  dataCache = { base, text, loadedAt: Date.now() };
  return text;
}

// The visitor's IP is hashed with the day, so raw addresses are never stored.
export async function visitorId(ip, day) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day}:${ip || "unknown"}`));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const reply = (status, body) => ({ status, body });

export async function handleChat({ body, ip, ask, dataBaseUrl, budgetUsd, perVisitor, store }) {
  const messages = validateMessages(body && body.messages);
  if (typeof messages === "string") return reply(400, { error: messages });

  const day = new Date().toISOString().slice(0, 10);
  const refused = await store.reserve(day, await visitorId(ip, day), { budgetUsd, perVisitor });
  if (refused) return reply(429, refused);

  let dataText;
  try { dataText = await loadData(dataBaseUrl); } catch {
    return reply(503, { error: "The dashboard data could not be loaded right now." });
  }

  let result;
  try {
    result = await ask({ system: SYSTEM_PROMPT, data: dataText, messages });
  } catch (error) {
    if (error instanceof AiError) return reply(error.status, { error: error.message });
    return reply(502, { error: "The AI could not be reached. Please try again." });
  }

  await store.addSpend(day, result.usd || 0);

  if (result.refused) {
    return reply(200, { answer: "I can't help with that one. Ask me about the dashboard's countries, age groups or trends." });
  }
  const answer = roundNumbers((result.text || "").trim());
  if (!answer) return reply(502, { error: "The AI gave an empty answer. Please try rephrasing." });
  return reply(200, { answer: result.truncated ? `${answer}…` : answer });
}

export const LIMIT_MESSAGES = {
  daily: { error: "The AI chat has reached today's limit. It resets at midnight UTC.", limit: "daily" },
  visitor: { error: "You've reached today's question limit for the AI chat. It resets at midnight UTC.", limit: "visitor" },
};
