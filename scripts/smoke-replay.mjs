// Verifies that on reconnect to the same session ID, the DO replays
// conversation history. Mirrors a browser refresh.
import WebSocket from "ws";

const sessionId = `replay-${Date.now()}`;
const url = `ws://localhost:8787/ws/${sessionId}`;

function once(theme, chats) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let pending = chats.slice();
    let waiting = false;
    let collected = { directorMessages: 0, conversationReplay: null };
    const t = setTimeout(() => reject(new Error("timeout")), 60000);

    const send = (m) => ws.send(JSON.stringify(m));
    const next = () => {
      if (pending.length === 0) {
        setTimeout(() => { ws.close(); clearTimeout(t); resolve(collected); }, 500);
        return;
      }
      const line = pending.shift();
      console.log(`  > player: ${line}`);
      waiting = true;
      send({ type: "chat", content: line });
    };

    ws.on("open", () => {
      if (theme) send({ type: "set_theme", theme });
      else if (pending.length > 0) next();
    });
    ws.on("message", (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === "schema_ready") {
        if (theme) next();
      }
      if (msg.type === "conversation_replay") {
        collected.conversationReplay = msg.messages;
        console.log(`  < conversation_replay (${msg.messages.length} msgs)`);
        if (pending.length === 0) {
          setTimeout(() => { ws.close(); clearTimeout(t); resolve(collected); }, 500);
        }
      }
      if (msg.type === "director_message") {
        if (msg.final) {
          collected.directorMessages++;
          if (waiting) {
            waiting = false;
            setTimeout(next, 200);
          }
        }
      }
    });
    ws.on("error", (e) => { clearTimeout(t); reject(e); });
  });
}

(async () => {
  console.log("PASS 1: theme + 1 chat");
  const r1 = await once("ancient temple, cherry blossoms", ["make it harder"]);
  console.log(`  director messages: ${r1.directorMessages}`);

  console.log("\nPASS 2: reconnect same sessionId, expect replay");
  const r2 = await once(null, []);
  if (!r2.conversationReplay) {
    console.error("FAIL: no conversation_replay on reconnect");
    process.exit(1);
  }
  console.log(`  replay messages: ${r2.conversationReplay.length}`);
  for (const m of r2.conversationReplay) {
    console.log(`    [${m.role}] ${m.content.slice(0, 80)}${m.content.length > 80 ? "…" : ""}`);
  }
  if (r2.conversationReplay.length < 2) {
    console.error("FAIL: replay should contain at least player + director messages");
    process.exit(1);
  }
  console.log("\nOK");
})().catch((e) => { console.error("ERR:", e); process.exit(1); });
