// Asks Amazon Nova through Amazon Bedrock's Converse API. Used by the AWS Lambda
// (aws.js). There is no API key: the Lambda's IAM role grants bedrock:InvokeModel,
// and usage is billed to the AWS account (Free Tier credits apply).
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { AiError } from "./chat.js";
import { costUsd, NOVA_PRICE } from "./limits.js";

export const DEFAULT_MODEL = "apac.amazon.nova-lite-v1:0"; // stays in Asia-Pacific regions
const MAX_TOKENS = 800; // answers are short

export function askBedrock({ modelId = DEFAULT_MODEL, timeoutMs, client = new BedrockRuntimeClient({}) } = {}) {
  return async ({ system, data, messages }) => {
    const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
    let r;
    try {
      r = await client.send(new ConverseCommand({
        modelId,
        system: [{ text: system }, { text: data }],
        messages: messages.map((m) => ({ role: m.role, content: [{ text: m.content }] })),
        inferenceConfig: { maxTokens: MAX_TOKENS, temperature: 0.2 },
      }), { abortSignal: signal });
    } catch (error) {
      const name = error?.name || "";
      console.error("Bedrock error:", name, error?.message);
      if (name === "ThrottlingException" || name === "ServiceQuotaExceededException") throw new AiError(503, "The AI is busy. Please try again in a minute.");
      if (name === "AccessDeniedException" || name === "ResourceNotFoundException") throw new AiError(500, "The AI chat is not set up correctly.");
      if (name === "AbortError" || name === "TimeoutError") throw new AiError(504, "The AI took too long to answer. Please try again.");
      throw new AiError(502, "The AI could not answer just now. Please try again.");
    }
    const u = r.usage || {};
    return {
      text: (r.output?.message?.content || []).map((b) => b.text || "").join(""),
      usd: costUsd({
        input_tokens: u.inputTokens, output_tokens: u.outputTokens,
        cache_read_input_tokens: u.cacheReadInputTokens, cache_creation_input_tokens: u.cacheWriteInputTokens,
      }, NOVA_PRICE),
      refused: r.stopReason === "guardrail_intervened" || r.stopReason === "content_filtered",
      truncated: r.stopReason === "max_tokens",
    };
  };
}
