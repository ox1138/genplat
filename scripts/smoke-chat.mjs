// Smoke test for the director chat: set a theme, then send a few messages.
// Streams director_message chunks to stdout as they arrive.
import WebSocket from "ws";

const sessionId = `smoke-${Date.now()}`;
const url = `ws://localhost:8787/ws/${sessionId}`;
const theme = "ancient Japanese temple, cherry blossoms, spirit enemies";
const playerLines = process.argv.slice(2);
if (playerLines.length === 0) {
  playerLines.push("this is too easy, make it harder");
}

console.log(`connecting to ${url}`);
const ws = new WebSocket(url);

let schemaReady = false;
let pending = playerLines.slice();
let waitingFinal = false;

const sendNext = () => {
  if (pending.length === 0) {
    setTimeout(() => {
      ws.close();
      process.exit(0);
    }, 500);
    return;
  }
  const line = pending.shift();
  console.log(`\n[player] ${line}`);
  process.stdout.write("[director] ");
  waitingFinal = true;
  ws.send(JSON.stringify({ type: "chat", content: line }));
};

ws.on("open", () => {
  console.log("open. sending set_theme:", theme);
  ws.send(JSON.stringify({ type: "set_theme", theme }));
});

ws.on("message", (data) => {
  const msg = JSON.parse(data.toString());
  switch (msg.type) {
    case "schema_status":
      if (msg.status === "error") {
        console.error("\nschema error:", msg.message);
        process.exit(1);
      }
      break;
    case "schema_ready":
      console.log("schema ready.");
      schemaReady = true;
      sendNext();
      break;
    case "schema_patch":
      console.log("\n[patch]", JSON.stringify(msg.patch));
      break;
    case "regen_started":
      console.log(`[regen_started] ${msg.assets.join(", ")}`);
      break;
    case "director_message":
      if (msg.chunk) process.stdout.write(msg.chunk);
      if (msg.final) {
        process.stdout.write("\n");
        waitingFinal = false;
        // small pause then next
        if (schemaReady) setTimeout(sendNext, 300);
      }
      break;
  }
});

ws.on("error", (e) => {
  console.error("ws error:", e.message);
  process.exit(1);
});

setTimeout(() => {
  if (waitingFinal || pending.length > 0) {
    console.error("\ntimeout");
    process.exit(1);
  }
}, 90_000);
