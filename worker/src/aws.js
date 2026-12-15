// AWS Lambda version of the chat proxy, behind an API Gateway HTTP API
// (infra/template.yaml). API Gateway handles CORS and only lets the dashboard's
// own pages call it from a browser.
//
// - The Anthropic API key is read once from SSM Parameter Store (SecureString,
//   name in ANTHROPIC_KEY_PARAMETER) and kept in memory; it never reaches the browser.
// - Counters live in DynamoDB (TABLE_NAME). Updates are atomic, so the per-visitor
//   limit is exact and the daily cap is overshot by at most the answers already
//   in progress when it is reached.

import { DynamoDBClient, GetItemCommand, UpdateItemCommand, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { handleChat, LIMIT_MESSAGES } from "./chat.js";

const ddb = new DynamoDBClient({});
const ssm = new SSMClient({});
let apiKey = null;

async function getApiKey() {
  if (!apiKey) {
    const r = await ssm.send(new GetParameterCommand({ Name: process.env.ANTHROPIC_KEY_PARAMETER, WithDecryption: true }));
    apiKey = r.Parameter.Value;
  }
  return apiKey;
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
  if (event.requestContext?.http?.method !== "POST") return respond(405, { error: "Use POST." });
  let body;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body;
    body = JSON.parse(raw || "null");
  } catch { return respond(400, { error: "The request was not valid JSON." }); }

  let key;
  try { key = await getApiKey(); } catch (e) {
    console.error("Could not read the API key parameter:", e?.name);
    return respond(500, { error: "The AI chat is not set up correctly." });
  }

  const { status, body: out } = await handleChat({
    body,
    ip: event.requestContext?.http?.sourceIp,
    apiKey: key,
    dataBaseUrl: process.env.DATA_BASE_URL,
    budgetUsd: parseFloat(process.env.DAILY_BUDGET_USD),
    perVisitor: parseInt(process.env.PER_VISITOR_DAILY_QUESTIONS, 10),
    store: dynamoStore(process.env.TABLE_NAME),
    timeoutMs: 25000, // API Gateway gives up after 30 seconds
  });
  if (status >= 500) console.error("Chat error", status, out.error);
  return respond(status, out);
}
