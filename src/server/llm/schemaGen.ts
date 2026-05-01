import type { GameSchema } from "../../shared/gameSchema";
import { GameSchemaZ } from "../validation/schema";
import { clampSchema } from "../validation/clamp";
import { applyCrossFieldRules } from "../validation/crossField";
import { SCHEMA_GEN_SYSTEM, buildSchemaGenUserPrompt } from "./prompts";
import type { Env } from "../env";

const MODEL = "@cf/meta/llama-3.1-70b-instruct";

export async function generateSchemaFromTheme(theme: string, env: Env): Promise<GameSchema> {
  const raw = await callLlama(theme, env);
  const json = extractJson(raw);
  const parsed = GameSchemaZ.safeParse(json);
  if (!parsed.success) {
    console.error("schema gen: zod validation failed", parsed.error.issues);
    console.error("raw:", raw);
    throw new Error("LLM returned schema that failed validation");
  }
  return applyCrossFieldRules(clampSchema(parsed.data));
}

async function callLlama(theme: string, env: Env): Promise<string> {
  const result = (await env.AI.run(MODEL, {
    messages: [
      { role: "system", content: SCHEMA_GEN_SYSTEM },
      { role: "user", content: buildSchemaGenUserPrompt(theme) },
    ],
    temperature: 0.7,
    max_tokens: 800,
  })) as { response?: string } | string;

  if (typeof result === "string") return result;
  return result.response ?? "";
}

function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  // Strip a leading ```json ... ``` fence if Llama added one
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const candidate = fenced ? fenced[1] : trimmed;
  // Find the first { ... } block — defensive against trailing chatter
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) {
    throw new Error("no JSON object in LLM response");
  }
  const slice = candidate.slice(first, last + 1);
  return JSON.parse(slice);
}
