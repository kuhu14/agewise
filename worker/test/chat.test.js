// Checks the shared chat core's limits and the DynamoDB store, without calling Claude or AWS.
import assert from "node:assert/strict";
import { handleChat, visitorId, LIMIT_MESSAGES } from "../src/chat.js";
import { dynamoStore, handler } from "../src/aws.js";

const q = (c) => ({ role: "user", content: c });
const noStore = { reserve: async () => { throw new Error("should not be called"); }, addSpend: async () => {} };

// Bad input is refused before any counter is touched.
let r = await handleChat({ body: { messages: [] }, store: noStore });
assert.equal(r.status, 400);
r = await handleChat({ body: null, store: noStore });
assert.equal(r.status, 400);

// A refusal from the store stops the request before Claude is called.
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
assert.equal((await handler({ requestContext: { http: { method: "POST" } }, body: "{bad" })).statusCode, 400);
console.log("chat checks passed");
