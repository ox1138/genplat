// Quick WS smoke test against `wrangler dev`. Not part of production build.
// Usage: node scripts/smoke-ws.mjs
import WebSocket from "ws";

const sessionId = `smoke-${Date.now()}`;
const url = `ws://localhost:8787/ws/${sessionId}`;
const theme = process.argv[2] ?? "deep sea ruins, glowing coral, jellyfish wisps";

console.log(`connecting to ${url}`);
const ws = new WebSocket(url);

const timeout = setTimeout(() => {
  console.error("timeout: no schema_ready in 60s");
  process.exit(1);
}, 60_000);

ws.on("open", () => {
  console.log("open. sending set_theme:", theme);
  ws.send(JSON.stringify({ type: "set_theme", theme }));
});

ws.on("message", (data) => {
  const msg = JSON.parse(data.toString());
  console.log("←", msg.type, msg.status ?? "");
  if (msg.type === "schema_ready") {
    console.log(JSON.stringify(msg.schema, null, 2));
    clearTimeout(timeout);
    ws.close();
    process.exit(0);
  }
  if (msg.type === "schema_status" && msg.status === "error") {
    console.error("error:", msg.message);
    clearTimeout(timeout);
    ws.close();
    process.exit(1);
  }
});

ws.on("error", (e) => {
  console.error("ws error:", e.message);
  process.exit(1);
});
