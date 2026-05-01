import type { ServerEvent, ClientMessage } from "../../shared/wireEvents";

type Handler = (event: ServerEvent) => void;

export class DirectorWS {
  private socket: WebSocket | null = null;
  private url: string;
  private handlers = new Set<Handler>();
  private reconnectAttempts = 0;
  private closedByUser = false;
  private pingTimer: number | null = null;

  constructor(sessionId: string) {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    this.url = `${proto}://${window.location.host}/ws/${encodeURIComponent(sessionId)}`;
  }

  connect() {
    this.closedByUser = false;
    this.openSocket();
  }

  private openSocket() {
    if (this.socket && this.socket.readyState !== WebSocket.CLOSED) return;
    const ws = new WebSocket(this.url);
    this.socket = ws;

    ws.addEventListener("open", () => {
      this.reconnectAttempts = 0;
      this.startPing();
    });

    ws.addEventListener("message", (ev) => {
      try {
        const data = JSON.parse(ev.data) as ServerEvent;
        for (const h of this.handlers) h(data);
      } catch (err) {
        console.error("ws parse failed:", err);
      }
    });

    ws.addEventListener("close", () => {
      this.stopPing();
      if (this.closedByUser) return;
      const delay = Math.min(8000, 500 * 2 ** this.reconnectAttempts);
      this.reconnectAttempts++;
      setTimeout(() => this.openSocket(), delay);
    });

    ws.addEventListener("error", (err) => {
      console.warn("ws error:", err);
    });
  }

  private startPing() {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      this.send({ type: "ping" });
    }, 25_000);
  }

  private stopPing() {
    if (this.pingTimer != null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  send(msg: ClientMessage) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(msg));
    }
  }

  on(handler: Handler) {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  close() {
    this.closedByUser = true;
    this.stopPing();
    this.socket?.close();
  }
}

export function getOrCreateSessionId(): string {
  const KEY = "themegen-session";
  // ?session=<id> in the URL takes priority — handy for "open this session and
  // replay its cached assets without regenerating". Updates sessionStorage so
  // subsequent reloads stay in that session.
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("session");
  if (fromUrl) {
    sessionStorage.setItem(KEY, fromUrl);
    return fromUrl;
  }
  let id = sessionStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(KEY, id);
  }
  return id;
}
