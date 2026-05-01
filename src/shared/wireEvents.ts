import type { GameSchema } from "./gameSchema";

export type ThemeStatus = "idle" | "generating" | "ready" | "error";

export interface WireConversationMessage {
  role: "player" | "director";
  content: string;
}

export type ServerEvent =
  | { type: "schema_status"; status: ThemeStatus; message?: string }
  | { type: "schema_ready"; schema: GameSchema }
  | { type: "schema_patch"; patch: Partial<GameSchema> }
  | { type: "director_message"; chunk: string; final?: boolean }
  | { type: "conversation_replay"; messages: WireConversationMessage[] }
  | {
      type: "asset_ready";
      key: "tileset" | "player" | "enemy" | "background";
      version: number;
      urls: string[];
    }
  | {
      type: "regen_started";
      assets: Array<"tileset" | "player" | "enemy" | "background">;
      estimatedSeconds: number;
    };

export type ClientMessage =
  | { type: "set_theme"; theme: string }
  | { type: "chat"; content: string }
  | { type: "ping" };
