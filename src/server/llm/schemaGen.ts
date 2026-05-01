import type { GameSchema } from "../../shared/gameSchema";
import { GameSchemaZ } from "../validation/schema";
import { clampSchema } from "../validation/clamp";
import { applyCrossFieldRules } from "../validation/crossField";
import { SCHEMA_GEN_SYSTEM, buildSchemaGenUserPrompt } from "./prompts";
import type { Env } from "../env";

const MODEL = "@cf/meta/llama-3.1-70b-instruct";
const MAX_ATTEMPTS = 2;

// Synonym map for enums the LLM tends to invent. Applied before Zod validation
// so a "volcano" theme producing hazardType:"lava" still parses.
const HAZARD_SYNONYMS: Record<string, "pit" | "spikes" | "water"> = {
  lava: "pit",
  magma: "pit",
  fire: "pit",
  flame: "pit",
  void: "pit",
  abyss: "pit",
  hole: "pit",
  chasm: "pit",
  thorns: "spikes",
  barbs: "spikes",
  needles: "spikes",
  glass: "spikes",
  shards: "spikes",
  acid: "water",
  poison: "water",
  toxin: "water",
  slime: "water",
  ooze: "water",
};

const GAP_SYNONYMS: Record<string, "small" | "medium" | "large"> = {
  tiny: "small",
  narrow: "small",
  short: "small",
  mid: "medium",
  moderate: "medium",
  big: "large",
  huge: "large",
  wide: "large",
  vast: "large",
};

const ENEMY_TYPE_SYNONYMS: Record<string, "patrol" | "chase" | "stationary"> = {
  patrolling: "patrol",
  walking: "patrol",
  pacing: "patrol",
  chasing: "chase",
  pursuing: "chase",
  hunter: "chase",
  hunting: "chase",
  static: "stationary",
  fixed: "stationary",
  idle: "stationary",
  standing: "stationary",
};

export async function generateSchemaFromTheme(theme: string, env: Env): Promise<GameSchema> {
  let lastRaw = "";
  let lastIssues: string[] = [];

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const messages =
      attempt === 0
        ? [
            { role: "system" as const, content: SCHEMA_GEN_SYSTEM },
            { role: "user" as const, content: buildSchemaGenUserPrompt(theme) },
          ]
        : [
            { role: "system" as const, content: SCHEMA_GEN_SYSTEM },
            { role: "user" as const, content: buildSchemaGenUserPrompt(theme) },
            { role: "assistant" as const, content: lastRaw },
            {
              role: "user" as const,
              content: `Your previous response failed validation:\n${lastIssues.join("\n")}\n\nReturn a corrected JSON object using only the exact enum values listed in the system message. Output ONLY the JSON.`,
            },
          ];

    const raw = await callLlama(messages, env);
    lastRaw = raw;
    let json: unknown;
    try {
      json = extractJson(raw);
    } catch (err) {
      lastIssues = [`could not parse JSON from response: ${(err as Error).message}`];
      continue;
    }
    const coerced = coerceEnumSynonyms(json);
    const parsed = GameSchemaZ.safeParse(coerced);
    if (parsed.success) {
      return applyCrossFieldRules(clampSchema(parsed.data));
    }
    lastIssues = parsed.error.issues.map(
      (i) => `path=${i.path.join(".")} ${i.message}`,
    );
    console.warn(`schema gen attempt ${attempt + 1} failed:`, lastIssues);
    console.warn("raw:", raw.slice(0, 800));
  }

  console.error("schema gen exhausted retries; last issues:", lastIssues);
  console.error("last raw:", lastRaw);
  throw new Error("LLM returned schema that failed validation");
}

async function callLlama(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  env: Env,
): Promise<string> {
  const result = (await env.AI.run(MODEL, {
    messages,
    temperature: 0.7,
    max_tokens: 800,
  })) as { response?: string } | string;

  if (typeof result === "string") return result;
  return result.response ?? "";
}

function coerceEnumSynonyms(input: unknown): unknown {
  if (!input || typeof input !== "object") return input;
  const obj = input as Record<string, unknown>;
  const level = obj.level as Record<string, unknown> | undefined;
  if (level && typeof level.hazardType === "string") {
    const v = level.hazardType.toLowerCase();
    if (v in HAZARD_SYNONYMS) level.hazardType = HAZARD_SYNONYMS[v];
  }
  if (level && typeof level.gapSize === "string") {
    const v = level.gapSize.toLowerCase();
    if (v in GAP_SYNONYMS) level.gapSize = GAP_SYNONYMS[v];
  }
  const enemies = obj.enemies as Record<string, unknown> | undefined;
  if (enemies && typeof enemies.type === "string") {
    const v = enemies.type.toLowerCase();
    if (v in ENEMY_TYPE_SYNONYMS) enemies.type = ENEMY_TYPE_SYNONYMS[v];
  }
  return obj;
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
