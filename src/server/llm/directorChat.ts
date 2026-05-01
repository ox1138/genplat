import { z } from "zod";
import type { GameSchema, AssetKind } from "../../shared/gameSchema";
import { GameSchemaPatchZ } from "../validation/schema";
import { clampPatch } from "../validation/clamp";
import {
  PATCH_DELIMITER,
  buildDirectorSystemPrompt,
  DIRECTOR_RETRY_PROMPT,
} from "./prompts";
import type { Env } from "../env";

const MODEL = "@cf/meta/llama-3.1-70b-instruct";
const STREAM_TIMEOUT_MS = 12_000; // generous for full response; PRD's 5s was per-token-flow
const MAX_RETRIES = 1;

export interface ConversationMessage {
  role: "player" | "director";
  content: string;
  timestamp: number;
}

const ASSET_KINDS = ["tileset", "player", "enemy", "background"] as const;

const RegenZ = z.object({
  patch: GameSchemaPatchZ.nullable(),
  requiresRegen: z.array(z.enum(ASSET_KINDS)).default([]),
});

export interface DirectorTurnResult {
  dialogue: string;
  patch: Partial<GameSchema> | null;
  requiresRegen: AssetKind[];
  rawResponse: string;
}

export async function runDirectorTurn(args: {
  playerMessage: string;
  conversation: ConversationMessage[];
  schema: GameSchema;
  env: Env;
  onDialogueChunk: (chunk: string) => void;
}): Promise<DirectorTurnResult> {
  const { playerMessage, conversation, schema, env, onDialogueChunk } = args;

  const messages = buildMessages(schema, conversation, playerMessage);

  const streamed = await streamWithDelimiter(messages, env, onDialogueChunk);

  let parsed = tryParse(streamed.tail);
  if (!parsed) {
    const retryMessages = [
      ...messages,
      { role: "assistant" as const, content: streamed.full },
      { role: "user" as const, content: DIRECTOR_RETRY_PROMPT },
    ];
    for (let i = 0; i < MAX_RETRIES && !parsed; i++) {
      const retry = await callOnce(retryMessages, env);
      parsed = tryParse(retry);
      if (!parsed) console.warn("director retry produced invalid JSON:", retry);
    }
  }

  if (!parsed) {
    return {
      dialogue: streamed.dialogue.trim() || "(I can't quite shape that yet — try again?)",
      patch: null,
      requiresRegen: [],
      rawResponse: streamed.full,
    };
  }

  return {
    dialogue: streamed.dialogue.trim(),
    patch: parsed.patch ? clampPatch(parsed.patch) : null,
    requiresRegen: parsed.requiresRegen,
    rawResponse: streamed.full,
  };
}

function buildMessages(
  schema: GameSchema,
  conversation: ConversationMessage[],
  playerMessage: string,
) {
  const recent = conversation.slice(-10);
  return [
    { role: "system" as const, content: buildDirectorSystemPrompt(schema) },
    ...recent.map((m) => ({
      role: (m.role === "player" ? "user" : "assistant") as "user" | "assistant",
      content: m.content,
    })),
    { role: "user" as const, content: playerMessage },
  ];
}

interface StreamResult {
  dialogue: string;
  tail: string; // text after ###PATCH###
  full: string;
}

async function streamWithDelimiter(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  env: Env,
  onDialogueChunk: (chunk: string) => void,
): Promise<StreamResult> {
  const stream = (await env.AI.run(MODEL, {
    messages,
    stream: true,
    temperature: 0.6,
    max_tokens: 600,
  })) as unknown as ReadableStream<Uint8Array>;

  const reader = stream.getReader();
  const decoder = new TextDecoder();

  let buffer = ""; // raw SSE buffer
  let full = ""; // entire model output
  let dialogueFlushed = 0;
  let delimiterFound = false;
  let tail = "";

  const HOLDBACK = PATCH_DELIMITER.length;
  const deadline = Date.now() + STREAM_TIMEOUT_MS;

  try {
    while (true) {
      if (Date.now() > deadline) {
        console.warn("director stream timeout");
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const token = parseSseLine(line);
        if (token === null) continue;
        if (token === "__DONE__") {
          break;
        }
        full += token;

        if (delimiterFound) {
          tail += token;
          continue;
        }

        const idx = full.indexOf(PATCH_DELIMITER);
        if (idx >= 0) {
          // Flush remaining dialogue (everything from where we last flushed up to the delimiter)
          const remaining = full.slice(dialogueFlushed, idx);
          if (remaining.length > 0) onDialogueChunk(remaining);
          dialogueFlushed = idx;
          delimiterFound = true;
          tail = full.slice(idx + PATCH_DELIMITER.length);
        } else {
          // Flush all but the trailing HOLDBACK chars (the delimiter could be starting)
          const safeEnd = full.length - HOLDBACK;
          if (safeEnd > dialogueFlushed) {
            onDialogueChunk(full.slice(dialogueFlushed, safeEnd));
            dialogueFlushed = safeEnd;
          }
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* noop */
    }
  }

  if (!delimiterFound) {
    // No delimiter ever arrived — flush whatever is left as dialogue
    if (dialogueFlushed < full.length) onDialogueChunk(full.slice(dialogueFlushed));
  }

  const dialogue = delimiterFound
    ? full.slice(0, full.indexOf(PATCH_DELIMITER))
    : full;

  return { dialogue, tail, full };
}

function parseSseLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload) return null;
  if (payload === "[DONE]") return "__DONE__";
  try {
    const obj = JSON.parse(payload) as { response?: string };
    return obj.response ?? "";
  } catch {
    return null;
  }
}

async function callOnce(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  env: Env,
): Promise<string> {
  const result = (await env.AI.run(MODEL, {
    messages,
    temperature: 0.4,
    max_tokens: 300,
  })) as { response?: string } | string;
  if (typeof result === "string") return result;
  return result.response ?? "";
}

function tryParse(raw: string): { patch: Partial<GameSchema> | null; requiresRegen: AssetKind[] } | null {
  const json = extractJson(raw);
  if (json === null) return null;
  const parsed = RegenZ.safeParse(json);
  if (!parsed.success) {
    console.warn("director patch validation failed:", parsed.error.issues);
    return null;
  }
  return {
    patch: (parsed.data.patch as Partial<GameSchema> | null) ?? null,
    requiresRegen: parsed.data.requiresRegen as AssetKind[],
  };
}

function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const candidate = fenced ? fenced[1] : trimmed;
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) return null;
  try {
    return JSON.parse(candidate.slice(first, last + 1));
  } catch {
    return null;
  }
}
