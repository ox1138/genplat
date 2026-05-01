// Drive the full pipeline: set a theme, wait for all 4 asset_ready events,
// then probe each URL to confirm R2 actually serves the bytes.
import WebSocket from "ws";

const sessionId = `assets-${Date.now()}`;
const url = `ws://localhost:8787/ws/${sessionId}`;
const theme = process.argv[2] ?? "frantic volcano with rivers of lava and fire imps";

const ws = new WebSocket(url);
let started = Date.now();
const ready = new Map();
const TIMEOUT = 240_000;

const timer = setTimeout(() => {
  console.error(`timeout — got ${ready.size} of 4 asset_ready in ${(TIMEOUT / 1000).toFixed(0)}s`);
  process.exit(1);
}, TIMEOUT);

ws.on("open", () => {
  console.log(`connected ${url}\nsending set_theme: ${theme}`);
  ws.send(JSON.stringify({ type: "set_theme", theme }));
});

ws.on("message", async (data) => {
  const msg = JSON.parse(data.toString());
  switch (msg.type) {
    case "schema_status":
      if (msg.status === "error") { console.error("schema error:", msg.message); process.exit(1); }
      console.log(`[${(Date.now()-started)/1000}s] schema_status: ${msg.status}`);
      break;
    case "schema_ready":
      console.log(`[${(Date.now()-started)/1000}s] schema_ready`);
      break;
    case "regen_started":
      console.log(`[${(Date.now()-started)/1000}s] regen_started: ${msg.assets.join(", ")} (~${msg.estimatedSeconds}s)`);
      break;
    case "asset_ready":
      console.log(`[${(Date.now()-started)/1000}s] asset_ready: ${msg.key} v${msg.version} (${msg.urls.length} files)`);
      ready.set(msg.key, msg.urls);
      if (ready.size === 4) {
        console.log("\nall 4 asset kinds ready. probing first URL of each:");
        for (const [k, urls] of ready) {
          const probe = urls[0].startsWith("http") ? urls[0] : `http://localhost:8787${urls[0]}`;
          const r = await fetch(probe);
          const len = r.headers.get("content-length");
          console.log(`  ${k}: ${probe} → ${r.status} ${r.headers.get("content-type")} ${len}b`);
        }
        clearTimeout(timer);
        ws.close();
        process.exit(0);
      }
      break;
    case "director_message":
      if (msg.chunk) process.stdout.write(`director> ${msg.chunk}`);
      if (msg.final) process.stdout.write("\n");
      break;
  }
});

ws.on("error", (e) => { console.error("ws error:", e.message); process.exit(1); });
