// Checks the Worker's data block matches the dashboard's figures, and the request checks.
// Run: npm test   (reads the data files from ../site/data)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeModel, buildDataText } from "../src/context.js";
import { validateMessages, costUsd } from "../src/limits.js";

const read = (p) => JSON.parse(readFileSync(new URL(`../../site/data/${p}`, import.meta.url), "utf8"));
const w = read("women_by_age.json"), l = read("age_likelihood.json"), f = read("country_factors.json");
const M = computeModel(w.rows, l, f);

const total = M.totals.reduce((a, t) => a + t.buyers, 0);
const ind = M.totals.find((t) => t.iso3 === "IND").buyers;
assert.equal(M.totals.length, 9);
assert.equal(M.totals[0].iso3, "IND");
assert.equal(M.totals[1].iso3, "USA", "biggest market outside India");
assert.ok(Math.abs(total / 1e6 - 318) < 1, `total ~318M, got ${total}`);
assert.ok(Math.abs(ind / 1e6 - 316) < 1, `India ~316M, got ${ind}`);
const usa = M.totals.find((t) => t.iso3 === "USA").buyers;
assert.ok(Math.abs(usa / 1e3 - 533) < 5, `USA ~533K, got ${usa}`);

const text = buildDataText(M, w.fetched);
assert.equal(text, buildDataText(computeModel(w.rows, l, f), w.fetched), "data block is stable");
assert.ok(!text.includes("PRODUCT:"), "no product line without a product file");
const prod = read("product.json");
const withProduct = buildDataText(M, w.fetched, prod);
assert.ok(withProduct.includes(`PRODUCT: ${prod.plural || prod.name}`), "product line when the file names one");
assert.equal(buildDataText(M, w.fetched, { name: "" }), text, "empty name stays neutral");
console.log(`data block: ${withProduct.length} chars, ~${Math.round(withProduct.length / 3.5)} tokens`);

const q = (c) => ({ role: "user", content: c }), a = (c) => ({ role: "assistant", content: c });
assert.deepEqual(validateMessages([q(" hi ")]), [q("hi")]);
assert.equal(typeof validateMessages([]), "string");
assert.equal(typeof validateMessages([a("x")]), "string");
assert.equal(typeof validateMessages([q("x".repeat(501))]), "string");
assert.equal(typeof validateMessages([q("a"), a("b")]), "string", "must end with a question");
assert.equal(typeof validateMessages([q("a"), q("b")]), "string", "roles must alternate");
assert.equal(typeof validateMessages([null, q("a")]), "object");
const long = [q("1"), a("1"), q("2"), a("2"), q("3"), a("3"), q("4"), a("4"), q("5")];
const kept = validateMessages(long);
assert.equal(kept.length, 5, "keeps the last 3 questions + 2 answers");
assert.equal(kept[0].content, "3");
assert.equal(validateMessages([q("a"), a("y".repeat(5000)), q("b")])[1].content.length, 4000);

assert.equal(costUsd({ input_tokens: 1e6 }), 5);
assert.equal(costUsd({ cache_read_input_tokens: 1e6, output_tokens: 1e6 }), 25.5);
// Age groups come ready-ranked, so the AI does not have to scan the table.
assert.match(text, /United Kingdom: 1\. 55-59 \(\d+\)/);
assert.match(text, /Canada: 1\. 60-64 \(\d+\)/);
assert.match(text, /Growth in all women aged 30-64[^\n]*\n1\. [A-Z][^:]+: [+-]\d/);
// Buyer filters: same figures as the dashboard with both filters on.
const bf = read("buyer_filters.json");
const MF = computeModel(w.rows, l, f, bf);
const tf = (iso) => MF.totals.find((t) => t.iso3 === iso);
assert.equal(tf("USA").buyers, usa, "wearers unchanged by filters");
assert.ok(Math.abs(tf("IND").affordable / 1e6 - 111) < 1, `India can afford ~111M, got ${tf("IND").affordable}`);
assert.ok(Math.abs(tf("IND").online / 1e6 - 15.3) < 0.1, `India online ~15.3M, got ${tf("IND").online}`);
assert.ok(Math.abs(tf("USA").online / 1e3 - 412) < 2, `USA online ~412K, got ${tf("USA").online}`);
const abroadOnline = MF.totals.filter((t) => t.iso3 !== "IND").reduce((a, t) => a + t.online, 0);
assert.ok(Math.abs(abroadOnline / 1e3 - 878) < 3, `abroad online ~878K, got ${abroadOnline}`);
assert.equal(MF.totals[1].iso3, "USA");
const textF = buildDataText(MF, w.fetched, prod);
assert.match(textF, /Three steps: likely wearers .* -> can afford it .* -> likely online buyers/);
assert.match(textF, /Largest age groups by likely online buyers[^\n]*\n/);
assert.match(textF, /United Kingdom \| 74 \|/);
assert.match(textF, /United Arab Emirates \| 55\* \|/);
console.log(`data block with filters: ~${Math.round(textF.length / 3.5)} tokens`);
console.log("all checks passed");

// Exact counts in AI answers are rounded like the dashboard.
import { roundNumbers } from "../src/chat.js";
assert.equal(roundNumbers("an estimated 110,576,998 women and 15,340,244 buyers"), "an estimated 111M women and 15.3M buyers");
assert.equal(roundNumbers("United States with 412,291 (412291)."), "United States with 412K (412K).");
assert.equal(roundNumbers("In 2025, 9,999 women aged 55-59, 62.9% online, ratio 1.25"), "In 2025, 9,999 women aged 55-59, 62.9% online, ratio 1.25");
assert.equal(roundNumbers("1,234,567,890 total; 18,000 weddings."), "1.23B total; 18K weddings.");
console.log("rounding checks passed");

// Price setting and India by state: same figures as the dashboard.
import { affordAtPrice } from "../src/context.js";
const ip = bf.india_price;
assert.ok(Math.abs(affordAtPrice(ip, 500) - 0.35) < 1e-9, "default price is the middle-income line");
assert.ok(Math.abs(affordAtPrice(ip, 250) - 0.545) < 0.01, `Rs 250 ~55%, got ${affordAtPrice(ip, 250)}`);
assert.ok(Math.abs(affordAtPrice(ip, 1500) - 0.093) < 0.01, `Rs 1500 ~9%, got ${affordAtPrice(ip, 1500)}`);
const MS = computeModel(w.rows, l, f, bf, read("india_states.json"));
assert.equal(MS.states.length, 36);
assert.equal(MS.states[0].state, "Maharashtra");
const stSum = MS.states.reduce((a, r) => a + r.value, 0), indOnline = MS.totals.find((t) => t.iso3 === "IND").online;
assert.ok(Math.abs(stSum - indOnline) < 40, `states add up to India (${stSum} vs ${indOnline})`);
const textS = buildDataText(MS, w.fetched, prod);
assert.match(textS, /India by state[^\n]*\n[^\n]*\n1\. Maharashtra \| \d+/);
assert.match(textS, /Rs 1500 = 9%/);
assert.match(textS, /buyers in India at each price.*Rs 1500 = 4[01]\d{5}\b/); // ~4.1M, matches the page
console.log(`data block with states: ~${Math.round(textS.length / 3.5)} tokens`);
console.log("state checks passed");
