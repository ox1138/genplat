import { DurableObject } from "cloudflare:workers";
import type { GameSchema, AssetKind } from "../shared/gameSchema";
import type { ServerEvent, ClientMessage, TileCollider } from "../shared/wireEvents";
import { generateSchemaFromTheme } from "./llm/schemaGen";
import { runDirectorTurn, type ConversationMessage } from "./llm/directorChat";
import { mergePatch } from "./schemaMerge";
import { applyCrossFieldRules } from "./validation/crossField";
import { generateAndUploadAssets } from "./images/pipeline";
import type { Env } from "./env";

const ALL_ASSETS: AssetKind[] = ["tileset", "player", "enemy", "background"];

interface SessionRow extends Record<string, SqlStorageValue> {
  id: string;
  schema: string | null;
  conversation: string | null;
  asset_state: string | null;
  created_at: number;
}

export class DirectorAgent extends DurableObject<Env> {
  private sessionId: string | null = null;
  private schema: GameSchema | null = null;
  private conversation: ConversationMessage[] = [];
  private chatInFlight = false;
  private regenInFlight = false;
  private assetVersion = 0;
  private latestAssets: Map<
    AssetKind,
    { version: number; urls: string[]; colliders?: (TileCollider | null)[] }
  > = new Map();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS session (
        id TEXT PRIMARY KEY,
        schema TEXT,
        conversation TEXT,
        asset_state TEXT,
        created_at INTEGER
      );
    `);
    // asset_state column existed but was unused; we now store the asset cache
    // there so a hibernation/refresh doesn't lose the URLs.
    this.loadSession();
  }

  private loadSession() {
    const rows = this.ctx.storage.sql
      .exec<SessionRow>("SELECT * FROM session LIMIT 1")
      .toArray();
    if (rows.length > 0) {
      const row = rows[0];
      this.sessionId = row.id;
      if (row.schema) {
        try {
          this.schema = JSON.parse(row.schema) as GameSchema;
        } catch {
          this.schema = null;
        }
      }
      if (row.conversation) {
        try {
          this.conversation = JSON.parse(row.conversation) as ConversationMessage[];
        } catch {
          this.conversation = [];
        }
      }
      if (row.asset_state) {
        try {
          const parsed = JSON.parse(row.asset_state) as {
            version?: number;
            assets?: Record<
              string,
              { version: number; urls: string[]; colliders?: (TileCollider | null)[] }
            >;
          };
          this.assetVersion = parsed.version ?? 0;
          if (parsed.assets) {
            for (const [kind, info] of Object.entries(parsed.assets)) {
              this.latestAssets.set(kind as AssetKind, info);
            }
          }
          console.log(
            `[DO] restored ${this.latestAssets.size} cached asset kinds (v${this.assetVersion})`,
          );
        } catch (err) {
          console.warn("[DO] asset_state parse failed:", err);
        }
      }
    }
  }

  private persistAssetState() {
    if (!this.sessionId) return;
    const payload = {
      version: this.assetVersion,
      assets: Object.fromEntries(this.latestAssets.entries()),
    };
    this.ctx.storage.sql.exec(
      "UPDATE session SET asset_state = ? WHERE id = ?",
      JSON.stringify(payload),
      this.sessionId,
    );
  }

  private persistSchema() {
    if (!this.sessionId || !this.schema) return;
    this.ctx.storage.sql.exec(
      "UPDATE session SET schema = ? WHERE id = ?",
      JSON.stringify(this.schema),
      this.sessionId,
    );
  }

  private persistConversation() {
    if (!this.sessionId) return;
    this.ctx.storage.sql.exec(
      "UPDATE session SET conversation = ? WHERE id = ?",
      JSON.stringify(this.conversation.slice(-40)),
      this.sessionId,
    );
  }

  private ensureSession(id: string) {
    if (this.sessionId) return;
    this.sessionId = id;
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO session (id, schema, conversation, asset_state, created_at) VALUES (?, NULL, '[]', '{}', ?)",
      id,
      Date.now(),
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const sessionId = url.pathname.split("/").pop() || crypto.randomUUID();

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }

    this.ensureSession(sessionId);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);

    if (this.schema) {
      this.sendTo(server, { type: "schema_status", status: "ready" });
      this.sendTo(server, { type: "schema_ready", schema: this.schema });
      if (this.conversation.length > 0) {
        this.sendTo(server, {
          type: "conversation_replay",
          messages: this.conversation.map((m) => ({ role: m.role, content: m.content })),
        });
      }
      // SQLite cache is the index; R2 is the source of truth. If the index is
      // empty (legacy session, .wrangler/state wipe, or pre-persist code path)
      // rebuild it by listing R2. Don't await — release the upgrade response
      // and stream asset_ready events as the rebuild lands.
      if (this.latestAssets.size === 0) {
        this.rebuildAssetCacheFromR2()
          .then(() => this.replayCachedAssetsTo(server))
          .catch((err) => console.error("[DO] R2 cache rebuild failed:", err));
      } else {
        this.replayCachedAssetsTo(server);
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  private replayCachedAssetsTo(ws: WebSocket) {
    for (const [kind, info] of this.latestAssets) {
      this.sendTo(ws, {
        type: "asset_ready",
        key: kind,
        version: info.version,
        urls: info.urls,
        colliders: info.colliders,
      });
    }
  }

  private async rebuildAssetCacheFromR2(): Promise<void> {
    if (!this.sessionId) return;
    const prefix = `sessions/${this.sessionId}/`;
    const list = await this.env.R2.list({ prefix, limit: 1000 });

    const tileRe = /\/tileset\/v(\d+)\/tile_(\d+)_(\d+)\.png$/;
    const frameRe = /\/(player|enemy)\/v(\d+)\/frame_(\d+)\.png$/;
    const bgRe = /\/background\/v(\d+)\/bg\.png$/;

    type Entry = { key: string; sortIndex: number };
    const byKind: Record<AssetKind, Map<number, Entry[]>> = {
      tileset: new Map(),
      player: new Map(),
      enemy: new Map(),
      background: new Map(),
    };
    const push = (kind: AssetKind, v: number, e: Entry) => {
      const arr = byKind[kind].get(v) ?? [];
      arr.push(e);
      byKind[kind].set(v, arr);
    };

    for (const obj of list.objects) {
      let m: RegExpMatchArray | null;
      if ((m = obj.key.match(tileRe))) {
        const r = Number(m[2]);
        const c = Number(m[3]);
        push("tileset", Number(m[1]), { key: obj.key, sortIndex: r * 1000 + c });
      } else if ((m = obj.key.match(frameRe))) {
        push(m[1] as "player" | "enemy", Number(m[2]), {
          key: obj.key,
          sortIndex: Number(m[3]),
        });
      } else if ((m = obj.key.match(bgRe))) {
        push("background", Number(m[1]), { key: obj.key, sortIndex: 0 });
      }
    }

    let restored = 0;
    let maxVersion = 0;
    for (const kind of Object.keys(byKind) as AssetKind[]) {
      const versions = byKind[kind];
      if (versions.size === 0) continue;
      const latestV = Math.max(...versions.keys());
      const entries = versions.get(latestV)!;
      entries.sort((a, b) => a.sortIndex - b.sortIndex);
      this.latestAssets.set(kind, {
        version: latestV,
        urls: entries.map((e) => `/r2/${e.key}`),
      });
      if (latestV > maxVersion) maxVersion = latestV;
      restored++;
    }

    if (restored > 0) {
      this.assetVersion = Math.max(this.assetVersion, maxVersion);
      this.persistAssetState();
      console.log(
        `[DO] rebuilt asset cache from R2: ${restored} kinds (v${maxVersion})`,
      );
    } else {
      console.log(`[DO] R2 rebuild: no asset objects under ${prefix}`);
    }
  }

  async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    let data: ClientMessage;
    try {
      data = JSON.parse(message) as ClientMessage;
    } catch {
      return;
    }

    if (data.type === "set_theme") {
      await this.handleSetTheme(data.theme);
    } else if (data.type === "chat") {
      await this.handleChat(data.content);
    } else if (data.type === "ping") {
      // keepalive
    }
  }

  async webSocketClose() {}

  async webSocketError(_ws: WebSocket, error: unknown) {
    console.error("ws error:", error);
  }

  private async handleSetTheme(theme: string) {
    if (!theme || theme.trim().length < 2) {
      this.broadcast({ type: "schema_status", status: "error", message: "theme too short" });
      return;
    }
    this.broadcast({ type: "schema_status", status: "generating" });
    try {
      const schema = await generateSchemaFromTheme(theme, this.env);
      this.schema = schema;
      this.conversation = [];
      this.latestAssets.clear();
      this.assetVersion = 0;
      this.persistSchema();
      this.persistConversation();
      this.persistAssetState();
      this.broadcast({ type: "schema_status", status: "ready" });
      this.broadcast({ type: "schema_ready", schema });
      // Fire all-asset generation in the background. The placeholder game is
      // already playable; assets POP in when ready.
      this.fireRegen(ALL_ASSETS);
    } catch (err) {
      console.error("set_theme failed:", err);
      this.broadcast({
        type: "schema_status",
        status: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async fireRegen(kinds: AssetKind[]) {
    if (!this.schema || !this.sessionId) return;
    if (kinds.length === 0) return;
    if (this.regenInFlight) {
      console.log("[regen] skipped — already in flight");
      return;
    }
    if (!this.env.OPENAI_API_KEY) {
      console.warn("[regen] OPENAI_API_KEY not set — skipping image generation");
      this.broadcast({
        type: "director_message",
        chunk: "(image gen disabled — set OPENAI_API_KEY to enable)",
        final: true,
      });
      return;
    }
    this.regenInFlight = true;
    this.assetVersion += 1;
    const version = this.assetVersion;
    this.broadcast({
      type: "regen_started",
      assets: kinds,
      estimatedSeconds: 18,
    });
    try {
      const { failed } = await generateAndUploadAssets({
        schema: this.schema,
        sessionId: this.sessionId,
        version,
        kinds,
        env: this.env,
        onAssetReady: (r) => {
          this.latestAssets.set(r.kind, {
            version: r.version,
            urls: r.urls,
            colliders: r.colliders,
          });
          this.persistAssetState();
          this.broadcast({
            type: "asset_ready",
            key: r.kind,
            version: r.version,
            urls: r.urls,
            colliders: r.colliders,
          });
        },
      });
      if (failed.length > 0) {
        this.broadcast({
          type: "director_message",
          chunk: `(asset gen failed for: ${failed.join(", ")} — keeping placeholders for those)`,
          final: true,
        });
      }
    } catch (err) {
      console.error("regen failed:", err);
    } finally {
      this.regenInFlight = false;
    }
  }

  private async handleChat(content: string) {
    const trimmed = content.trim();
    if (!trimmed) return;
    if (!this.schema) {
      this.broadcast({
        type: "director_message",
        chunk: "Set a theme first — I have nothing to direct yet.",
        final: true,
      });
      return;
    }
    if (this.chatInFlight) {
      this.broadcast({
        type: "director_message",
        chunk: "Hold on — I'm still working on the previous one.",
        final: true,
      });
      return;
    }
    this.chatInFlight = true;
    const playerMsg: ConversationMessage = {
      role: "player",
      content: trimmed,
      timestamp: Date.now(),
    };
    this.conversation.push(playerMsg);

    try {
      const result = await runDirectorTurn({
        playerMessage: trimmed,
        conversation: this.conversation.slice(0, -1),
        schema: this.schema,
        env: this.env,
        onDialogueChunk: (chunk) => {
          this.broadcast({ type: "director_message", chunk });
        },
      });

      // Final marker so the client locks the streaming bubble
      this.broadcast({ type: "director_message", chunk: "", final: true });

      const directorMsg: ConversationMessage = {
        role: "director",
        content: result.dialogue,
        timestamp: Date.now(),
      };
      this.conversation.push(directorMsg);

      if (result.patch) {
        const merged = applyCrossFieldRules(mergePatch(this.schema, result.patch));
        // Compute the actual diff vs current schema for the client patch event
        const effectivePatch = diffSchema(this.schema, merged);
        this.schema = merged;
        this.persistSchema();
        this.broadcast({ type: "schema_patch", patch: effectivePatch });
      }

      if (result.requiresRegen.length > 0) {
        this.fireRegen(result.requiresRegen);
      }

      this.persistConversation();
      // Optional debug
      if (result.rawResponse) console.log("director raw →", result.rawResponse);
    } catch (err) {
      console.error("handleChat failed:", err);
      this.broadcast({
        type: "director_message",
        chunk: "(director glitched — try again)",
        final: true,
      });
    } finally {
      this.chatInFlight = false;
    }
  }

  private broadcast(event: ServerEvent) {
    const payload = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch (err) {
        console.error("broadcast send failed:", err);
      }
    }
  }

  private sendTo(ws: WebSocket, event: ServerEvent) {
    try {
      ws.send(JSON.stringify(event));
    } catch (err) {
      console.error("sendTo failed:", err);
    }
  }
}

function diffSchema(prev: GameSchema, next: GameSchema): Partial<GameSchema> {
  const out: Partial<GameSchema> = {};
  if (JSON.stringify(prev.physics) !== JSON.stringify(next.physics))
    out.physics = next.physics;
  if (JSON.stringify(prev.level) !== JSON.stringify(next.level)) out.level = next.level;
  if (JSON.stringify(prev.enemies) !== JSON.stringify(next.enemies))
    out.enemies = next.enemies;
  if (JSON.stringify(prev.assets) !== JSON.stringify(next.assets)) out.assets = next.assets;
  if (JSON.stringify(prev.narrative) !== JSON.stringify(next.narrative))
    out.narrative = next.narrative;
  return out;
}
