// Checks the shared chat core, the Bedrock adapter and the DynamoDB store, without calling any AI model or AWS.
import assert from "node:assert/strict";
import { handleChat, visitorId, LIMIT_MESSAGES, AiError } from "../src/chat.js";
import { askBedrock } from "../src/bedrock.js";
import { askGemini } from "../src/gemini.js";
import { dynamoStore, handler } from "../src/aws.js";

const q = (c) => ({ role: "user", content: c });
const noStore = { reserve: async () => { throw new Error("should not be called"); }, addSpend: async () => {} };

// Bad input is refused before any counter is touched.
let r = await handleChat({ body: { messages: [] }, store: noStore });
assert.equal(r.status, 400);
r = await handleChat({ body: null, store: noStore });
assert.equal(r.status, 400);

// A refusal from the store stops the request before the AI is called.
r = await handleChat({ body: { messages: [q("hi")] }, ip: "1.2.3.4", store: { reserve: async () => LIMIT_MESSAGES.daily } });
assert.deepEqual(r, { status: 429, body: LIMIT_MESSAGES.daily });

// Visitor ids are stable per day and do not contain the IP.
const a = await visitorId("1.2.3.4", "2026-12-16"), b = await visitorId("1.2.3.4", "2026-12-17");
assert.equal(a, await visitorId("1.2.3.4", "2026-12-16"));
assert.notEqual(a, b);
assert.ok(!a.includes("1.2.3.4") && a.length === 24);

// DynamoDB store against an in-memory fake that honours the condition.
function fakeDynamo() {
  const items = new Map();
  return {
    items,
    async send(cmd) {
      const i = cmd.input, pk = i.Key.pk.S, item = items.get(pk) || {};
      if (cmd.constructor.name === "GetItemCommand") return { Item: items.get(pk) };
      const v = i.ExpressionAttributeValues;
      if (i.ConditionExpression) {
        const c = item.count ? Number(item.count.N) : null;
        if (c !== null && !(c < Number(v[":limit"].N))) {
          const e = new Error("failed"); e.name = "ConditionalCheckFailedException"; throw e;
        }
        item.count = { N: String((c || 0) + 1) };
      } else {
        item.amount = { N: String(Number(item.amount?.N || 0) + Number(v[":usd"].N)) };
      }
      item.expires = v[":exp"];
      items.set(pk, item);
      return {};
    },
  };
}
const fake = fakeDynamo(), store = dynamoStore("t", fake), lim = { budgetUsd: 0.05, perVisitor: 2 };
assert.equal(await store.reserve("d", "v1", lim), null);
assert.equal(await store.reserve("d", "v1", lim), null);
assert.deepEqual(await store.reserve("d", "v1", lim), LIMIT_MESSAGES.visitor, "third question refused");
assert.equal(await store.reserve("d", "v2", lim), null, "other visitors unaffected");
await store.addSpend("d", 0.03);
assert.equal(await store.reserve("d", "v3", lim), null, "under budget");
await store.addSpend("d", 0.03);
assert.deepEqual(await store.reserve("d", "v4", lim), LIMIT_MESSAGES.daily, "budget reached");
assert.equal(await store.reserve("d2", "v4", lim), null, "new day resets");
assert.ok(Number(fake.items.get("spend#d").expires.N) > Date.now() / 1000);

// Lambda handler: method and JSON checks happen before the key is read.
assert.equal((await handler({ requestContext: { http: { method: "GET" } } })).statusCode, 405);
assert.equal((await handler({ requestContext: { http: { method: "OPTIONS" } } })).statusCode, 204, "browser preflight succeeds");
assert.equal((await handler({ requestContext: { http: { method: "POST" } }, body: "{bad" })).statusCode, 400);
// Bedrock adapter against a fake client: request shape, answer, cost and errors.
let sent;
const fakeBedrock = (resp) => ({ async send(cmd) { sent = cmd.input; if (resp instanceof Error) throw resp; return resp; } });
const ok = { output: { message: { content: [{ text: "About 533K." }] } }, stopReason: "end_turn", usage: { inputTokens: 10000, outputTokens: 100 } };
let res = await askBedrock({ client: fakeBedrock(ok) })({ system: "S", data: "D", messages: [q("hi"), { role: "assistant", content: "a" }, q("more")] });
assert.equal(sent.modelId, "apac.amazon.nova-lite-v1:0");
assert.deepEqual(sent.system, [{ text: "S" }, { text: "D" }]);
assert.deepEqual(sent.messages[2], { role: "user", content: [{ text: "more" }] });
assert.equal(res.text, "About 533K.");
assert.ok(res.usd > 0 && res.usd < 0.01, "a question costs well under a cent");
assert.equal(res.refused, false);
res = await askBedrock({ client: fakeBedrock({ ...ok, stopReason: "max_tokens" }) })({ system: "S", data: "D", messages: [q("hi")] });
assert.equal(res.truncated, true);
const err = (name) => Object.assign(new Error(name), { name });
await assert.rejects(askBedrock({ client: fakeBedrock(err("ThrottlingException")) })({ system: "S", data: "D", messages: [q("hi")] }),
  (e) => e instanceof AiError && e.status === 503);
await assert.rejects(askBedrock({ client: fakeBedrock(err("AccessDeniedException")) })({ system: "S", data: "D", messages: [q("hi")] }),
  (e) => e instanceof AiError && e.status === 500);

// Gemini adapter against a fake fetch: request shape, answer, cost and errors.
let call;
const fakeFetch = (status, json) => async (url, init) => { call = { url, init, body: JSON.parse(init.body) }; return { ok: status < 400, status, json: async () => json }; };
const gOk = { candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: "About 533K." }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 5000, candidatesTokenCount: 80, thoughtsTokenCount: 200 } };
res = await askGemini({ apiKey: "k", fetchFn: fakeFetch(200, gOk) })({ system: "S", data: "D", messages: [q("hi"), { role: "assistant", content: "a" }, q("more")] });
assert.ok(call.url.endsWith("/models/gemini-flash-lite-latest:generateContent"));
assert.equal(call.init.headers["x-goog-api-key"], "k");
assert.deepEqual(call.body.systemInstruction.parts, [{ text: "S" }, { text: "D" }]);
assert.deepEqual(call.body.contents.map((c) => c.role), ["user", "model", "user"]);
assert.equal(res.text, "About 533K.", "thought parts are left out");
assert.ok(res.usd > 0 && res.usd < 0.01);
res = await askGemini({ apiKey: "k", fetchFn: fakeFetch(200, { ...gOk, candidates: [{ ...gOk.candidates[0], finishReason: "SAFETY" }] }) })({ system: "S", data: "D", messages: [q("hi")] });
assert.equal(res.refused, true);
// Busy or rate-limited: the fallback model answers instead.
const urls = [];
const flaky = async (url, init) => { urls.push(url); const busy = url.includes("gemini-flash-lite-latest");
  return { ok: !busy, status: busy ? 503 : 200, json: async () => (busy ? { error: { status: "UNAVAILABLE", message: "high demand" } } : gOk) }; };
res = await askGemini({ apiKey: "k", fetchFn: flaky, timeoutMs: 1000 })({ system: "S", data: "D", messages: [q("hi")] });
assert.equal(res.text, "About 533K.");
assert.deepEqual(urls.map((u) => u.split("/").pop()), ["gemini-flash-lite-latest:generateContent", "gemini-flash-latest:generateContent"]);
// With Flash as the main model, Flash-Lite is the backup.
urls.length = 0;
await askGemini({ apiKey: "k", model: "gemini-flash-latest", fetchFn: async (url) => { urls.push(url); return { ok: false, status: 503, json: async () => ({}) }; } })({ system: "S", data: "D", messages: [q("hi")] }).catch(() => {});
assert.deepEqual(urls.map((u) => u.split("/").pop()), ["gemini-flash-latest:generateContent", "gemini-flash-lite-latest:generateContent"]);
// Errors that another model would not fix are not retried.
urls.length = 0;
await assert.rejects(askGemini({ apiKey: "k", fetchFn: async (url) => { urls.push(url); return { ok: false, status: 403, json: async () => ({}) }; } })({ system: "S", data: "D", messages: [q("hi")] }));
assert.equal(urls.length, 1);
for (const [status, want] of [[429, 503], [403, 500], [400, 502], [500, 503]]) {
  await assert.rejects(askGemini({ apiKey: "k", fallbackModel: null, fetchFn: fakeFetch(status, { error: { status: "X", message: "m" } }) })({ system: "S", data: "D", messages: [q("hi")] }),
    (e) => e instanceof AiError && e.status === want, `HTTP ${status}`);
}

// The core turns an AiError into the reply the page shows, and records spend on success.
const okStore = { reserve: async () => null, spent: 0, async addSpend(d, u) { this.spent += u; } };
const dataServer = (await import("node:http")).createServer((req, rsp) => {
  const files = { "/data/women_by_age.json": { fetched: "x", rows: [] }, "/data/age_likelihood.json": [], "/data/country_factors.json": [] };
  const f = files[req.url]; rsp.writeHead(f ? 200 : 404, { "Content-Type": "application/json" }); rsp.end(JSON.stringify(f ?? {}));
});
await new Promise((ok2) => dataServer.listen(0, "127.0.0.1", ok2));
const base = `http://127.0.0.1:${dataServer.address().port}`;
r = await handleChat({ body: { messages: [q("hi")] }, ip: "1", dataBaseUrl: base, budgetUsd: 1, perVisitor: 5, store: okStore,
  ask: async () => { throw new AiError(503, "busy"); } });
assert.deepEqual(r, { status: 503, body: { error: "busy" } });
r = await handleChat({ body: { messages: [q("hi")] }, ip: "1", dataBaseUrl: base, budgetUsd: 1, perVisitor: 5, store: okStore,
  ask: async () => ({ text: " Yes. ", usd: 0.001 }) });
assert.deepEqual(r, { status: 200, body: { answer: "Yes." } });
assert.equal(okStore.spent, 0.001);
dataServer.close();
console.log("chat checks passed");
