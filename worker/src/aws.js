// AWS Lambda version of the chat proxy, behind an API Gateway HTTP API
// (infra/template.yaml). API Gateway handles CORS and only lets the dashboard's
// own pages call it from a browser.
//
// - AI_PROVIDER picks the model:
//     "gemini" (default): Google Gemini (gemini.js, model in GEMINI_MODEL). The API
//       key is read once from SSM Parameter Store (SecureString named in
//       GEMINI_KEY_PARAMETER) and kept in memory; it never reaches the browser.
//     "bedrock": Amazon Nova on Bedrock (bedrock.js, model in MODEL_ID). No key:
//       the function's IAM role is allowed to call the model.
// - Counters live in DynamoDB (TABLE_NAME). Updates are atomic, so the per-visitor
//   limit is exact and the daily cap is overshot by at most the answers already
//   in progress when it is reached.

import { DynamoDBClient, GetItemCommand, UpdateItemCommand, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { handleChat, LIMIT_MESSAGES } from "./chat.js";
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { askBedrock } from "./bedrock.js";
import { askGemini } from "./gemini.js";

const ddb = new DynamoDBClient({});
const TIMEOUT_MS = 25000; // API Gateway gives up after 30 seconds
let ask = null; // created on first use, then reused while the function stays warm

async function makeAsk(env = process.env) {
  if ((env.AI_PROVIDER || "gemini") === "bedrock") {
    return askBedrock({ modelId: env.MODEL_ID || undefined, timeoutMs: TIMEOUT_MS });
  }
  const r = await new SSMClient({}).send(new GetParameterCommand({ Name: env.GEMINI_KEY_PARAMETER, WithDecryption: true }));
  return askGemini({ apiKey: r.Parameter.Value, model: env.GEMINI_MODEL || undefined, timeoutMs: TIMEOUT_MS });
}

const expiresIn = (days) => ({ N: String(Math.floor(Date.now() / 1000) + days * 86400) });

export function dynamoStore(table, client = ddb) {
  return {
    async reserve(day, visitor, { budgetUsd, perVisitor }) {
      const spend = await client.send(new GetItemCommand({
        TableName: table, Key: { pk: { S: `spend#${day}` } }, ConsistentRead: true,
      }));
      if (parseFloat(spend.Item?.amount?.N || "0") >= budgetUsd) return LIMIT_MESSAGES.daily;
      try {
        await client.send(new UpdateItemCommand({
          TableName: table,
          Key: { pk: { S: `visitor#${day}#${visitor}` } },
          UpdateExpression: "ADD #c :one SET #e = :exp",
          ConditionExpression: "attribute_not_exists(#c) OR #c < :limit",
          ExpressionAttributeNames: { "#c": "count", "#e": "expires" },
          ExpressionAttributeValues: { ":one": { N: "1" }, ":limit": { N: String(perVisitor) }, ":exp": expiresIn(2) },
        }));
      } catch (e) {
        if (e instanceof ConditionalCheckFailedException || e?.name === "ConditionalCheckFailedException") return LIMIT_MESSAGES.visitor;
        throw e;
      }
      return null;
    },
    async addSpend(day, usd) {
      await client.send(new UpdateItemCommand({
        TableName: table,
        Key: { pk: { S: `spend#${day}` } },
        UpdateExpression: "ADD #a :usd SET #e = :exp",
        ExpressionAttributeNames: { "#a": "amount", "#e": "expires" },
        ExpressionAttributeValues: { ":usd": { N: usd.toFixed(6) }, ":exp": expiresIn(3) },
      }));
    },
  };
}

const respond = (statusCode, body) => ({
  statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

export async function handler(event) {
  const method = event.requestContext?.http?.method;
  // Browsers send OPTIONS first to ask permission (CORS preflight). The API's catch-all
  // route passes it here; it needs a success reply, and API Gateway adds the CORS headers.
  if (method === "OPTIONS") return { statusCode: 204 };
  if (method !== "POST") return respond(405, { error: "Use POST." });
  let body;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body;
    body = JSON.parse(raw || "null");
  } catch { return respond(400, { error: "The request was not valid JSON." }); }

  if (!ask) {
    try { ask = await makeAsk(); } catch (e) {
      console.error("Could not set up the AI model:", e?.name, e?.message);
      return respond(500, { error: "The AI chat is not set up correctly." });
    }
  }
  const { status, body: out } = await handleChat({
    body,
    ip: event.requestContext?.http?.sourceIp,
    ask,
    dataBaseUrl: process.env.DATA_BASE_URL,
    budgetUsd: parseFloat(process.env.DAILY_BUDGET_USD),
    perVisitor: parseInt(process.env.PER_VISITOR_DAILY_QUESTIONS, 10),
    store: dynamoStore(process.env.TABLE_NAME),
  });
  if (status >= 500) console.error("Chat error", status, out.error);
  return respond(status, out);
}
