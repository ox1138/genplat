import { useEffect, useMemo, useRef, useState } from "react";
import { PhaserGame, type PhaserGameHandle } from "./game/PhaserGame";
import { HUD } from "./components/HUD";
import { ThemePrompt } from "./components/ThemePrompt";
import { applyPatchToScene } from "./game/schemaApply";
import { DirectorWS, getOrCreateSessionId } from "./net/ws";
import type { GameSchema } from "../shared/gameSchema";
import type { ServerEvent, ThemeStatus } from "../shared/wireEvents";

export function App() {
  const sessionId = useMemo(() => getOrCreateSessionId(), []);
  const wsRef = useRef<DirectorWS | null>(null);
  const phaserRef = useRef<PhaserGameHandle | null>(null);

  const [schema, setSchema] = useState<GameSchema | null>(null);
  const [status, setStatus] = useState<ThemeStatus>("idle");
  const [errorMsg, setErrorMsg] = useState<string | undefined>();
  const [transcript, setTranscript] = useState<Array<{ from: "system" | "director" | "player"; text: string }>>([
    { from: "system", text: "type a theme to start. director chat arrives in Day 3." },
  ]);

  useEffect(() => {
    const ws = new DirectorWS(sessionId);
    wsRef.current = ws;
    const off = ws.on((event: ServerEvent) => {
      switch (event.type) {
        case "schema_status":
          setStatus(event.status);
          if (event.status === "error") {
            setErrorMsg(event.message);
            setTranscript((t) => [...t, { from: "system", text: `error: ${event.message ?? "unknown"}` }]);
          } else if (event.status === "generating") {
            setErrorMsg(undefined);
            setTranscript((t) => [...t, { from: "system", text: "director: drafting schema…" }]);
          }
          break;
        case "schema_ready":
          setSchema(event.schema);
          setStatus("ready");
          setTranscript((t) => [
            ...t,
            { from: "director", text: `schema ready — playerRole: ${event.schema.narrative.playerRole}, enemy: ${event.schema.narrative.enemyName}, goal: ${event.schema.narrative.goal}` },
          ]);
          break;
        case "schema_patch":
          setSchema((prev) => {
            if (!prev) return prev;
            const scene = phaserRef.current?.getPlayScene();
            if (scene) return applyPatchToScene(scene, prev, event.patch);
            return { ...prev, ...event.patch };
          });
          break;
        // director_message / asset_ready / regen_started land in Day 3 / Day 4
        default:
          break;
      }
    });
    ws.connect();
    return () => {
      off();
      ws.close();
      wsRef.current = null;
    };
  }, [sessionId]);

  const submitTheme = (theme: string) => {
    setErrorMsg(undefined);
    setStatus("generating");
    setTranscript((t) => [...t, { from: "player", text: theme }]);
    wsRef.current?.send({ type: "set_theme", theme });
  };

  const newTheme = () => {
    // Rotate session ID so the next connection lands on a fresh DO with no
    // cached schema. Reload is the simplest way to fully reset Phaser + WS.
    sessionStorage.removeItem("themegen-session");
    window.location.reload();
  };

  return (
    <div className="app">
      <main className="canvas-wrap">
        {schema ? (
          <>
            <PhaserGame ref={phaserRef} schema={schema} onSchemaUpdated={setSchema} />
            <HUD schema={schema} themeStatus={status === "ready" ? "ready" : status} />
          </>
        ) : (
          <ThemePrompt onSubmit={submitTheme} status={status} errorMessage={errorMsg} />
        )}
      </main>
      <aside className="chat-panel">
        <header className="chat-header">
          <span className="dot" /> director
          {schema && (
            <button
              type="button"
              className="chat-header-btn"
              onClick={newTheme}
              disabled={status === "generating"}
              title="discard this world and pick a new theme"
            >
              new theme
            </button>
          )}
        </header>
        <div className="chat-body">
          {transcript.map((m, i) => (
            <div key={i} className={`msg msg-${m.from}`}>
              {m.text}
            </div>
          ))}
        </div>
        <div className="chat-input">
          <input type="text" placeholder="(chat arrives in Day 3)" disabled />
        </div>
      </aside>
    </div>
  );
}
