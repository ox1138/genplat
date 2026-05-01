import { DurableObject } from "cloudflare:workers";
import type { GameSchema } from "../shared/gameSchema";
import type { ServerEvent, ClientMessage } from "../shared/wireEvents";
import { generateSchemaFromTheme } from "./llm/schemaGen";
import type { Env } from "./env";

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
    }
  }

  private persistSchema() {
    if (!this.sessionId || !this.schema) return;
    this.ctx.storage.sql.exec(
      "UPDATE session SET schema = ? WHERE id = ?",
      JSON.stringify(this.schema),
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

    // On reconnect, replay current state
    if (this.schema) {
      this.sendTo(server, { type: "schema_status", status: "ready" });
      this.sendTo(server, { type: "schema_ready", schema: this.schema });
    }

    return new Response(null, { status: 101, webSocket: client });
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
    } else if (data.type === "ping") {
      // no-op — keepalive
    }
  }

  async webSocketClose() {
    // Hibernation API will re-instantiate on next message; nothing to clean up here.
  }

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
      this.persistSchema();
      this.broadcast({ type: "schema_status", status: "ready" });
      this.broadcast({ type: "schema_ready", schema });
    } catch (err) {
      console.error("set_theme failed:", err);
      this.broadcast({
        type: "schema_status",
        status: "error",
        message: err instanceof Error ? err.message : String(err),
      });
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
