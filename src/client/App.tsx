import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PhaserGame, type PhaserGameHandle } from "./game/PhaserGame";
import { HUD } from "./components/HUD";
import { ThemePrompt } from "./components/ThemePrompt";
import { ChatPanel, type Msg } from "./components/ChatPanel";
import { PopOverlay } from "./components/PopOverlay";
import { applyPatchToScene } from "./game/schemaApply";
import { loadAssetTextures, swapTextures, type AssetReadyPayload } from "./game/hotSwap";
import type { PlayScene } from "./game/scenes/PlayScene";
import { DirectorWS, getOrCreateSessionId } from "./net/ws";
import type { AssetKind, GameSchema } from "../shared/gameSchema";
import type { ServerEvent, ThemeStatus } from "../shared/wireEvents";

export function App() {
  const sessionId = useMemo(() => getOrCreateSessionId(), []);
  const wsRef = useRef<DirectorWS | null>(null);
  const phaserRef = useRef<PhaserGameHandle | null>(null);

  const [schema, setSchema] = useState<GameSchema | null>(null);
  const [status, setStatus] = useState<ThemeStatus>("idle");
  const [errorMsg, setErrorMsg] = useState<string | undefined>();
  const [transcript, setTranscript] = useState<Msg[]>([
    { from: "system", text: "type a theme to start. once a world loads you can talk to the director here." },
  ]);
  const [streamingDirector, setStreamingDirector] = useState<string | null>(null);
  const [waitingDirector, setWaitingDirector] = useState(false);
  const [popTrigger, setPopTrigger] = useState(0);
  const pendingRegen = useRef<Set<AssetKind>>(new Set());
  // Holds asset_ready payloads that arrived before the Phaser scene mounted.
  // The R2-rebuild path can fire these before Phaser finishes booting, so we
  // queue per-kind (latest version wins) and drain in onSceneReady.
  const pendingAssets = useRef<Map<AssetKind, AssetReadyPayload>>(new Map());

  const pushMsg = (msg: Msg) => setTranscript((t) => [...t, msg]);

  const applyAssetReady = useCallback(
    async (scene: PlayScene, payload: AssetReadyPayload) => {
      const debugLink = `/debug/${sessionId}`;
      try {
        const keys = await loadAssetTextures(scene, payload);
        swapTextures(scene, payload, keys);
        pendingRegen.current.delete(payload.kind);
        pushMsg({
          from: "system",
          text: `${payload.kind} live (v${payload.version}) — ${payload.urls.length} files · debug: ${debugLink}`,
        });
        if (pendingRegen.current.size === 0) {
          setPopTrigger((n) => n + 1);
        }
      } catch (err) {
        console.warn("asset load failed:", err);
        pendingRegen.current.delete(payload.kind);
        pushMsg({
          from: "system",
          text: `${payload.kind} load failed: ${(err as Error).message ?? err}`,
        });
      }
    },
    [sessionId],
  );

  const handleSceneReady = useCallback(
    async (scene: PlayScene) => {
      if (pendingAssets.current.size === 0) return;
      const drained = Array.from(pendingAssets.current.values());
      pendingAssets.current.clear();
      pushMsg({
        from: "system",
        text: `scene ready — applying ${drained.length} queued asset${drained.length === 1 ? "" : "s"}`,
      });
      // Phaser's LoaderPlugin is per-scene and not safe to drive in parallel:
      // four overlapping start() calls in the same tick race the COMPLETE
      // event and our once-listeners miss it. Serialize.
      for (const payload of drained) {
        await applyAssetReady(scene, payload);
      }
    },
    [applyAssetReady],
  );

  useEffect(() => {
    const ws = new DirectorWS(sessionId);
    wsRef.current = ws;
    const off = ws.on((event: ServerEvent) => {
      switch (event.type) {
        case "schema_status":
          setStatus(event.status);
          if (event.status === "error") {
            setErrorMsg(event.message);
            pushMsg({ from: "system", text: `error: ${event.message ?? "unknown"}` });
          } else if (event.status === "generating") {
            setErrorMsg(undefined);
            pushMsg({ from: "system", text: "director: drafting schema…" });
          }
          break;
        case "schema_ready":
          setSchema(event.schema);
          setStatus("ready");
          // Only announce when this is a fresh ready state (not a replay on reconnect)
          // The replay path will overwrite the transcript with stored history.
          pushMsg({
            from: "director",
            text: `schema ready — playerRole: ${event.schema.narrative.playerRole}, enemy: ${event.schema.narrative.enemyName}, goal: ${event.schema.narrative.goal}`,
          });
          break;
        case "conversation_replay":
          // Replace the transcript with the persisted history so a refresh feels
          // continuous: any "make it harder" the director already executed is
          // still visible after the reload.
          setTranscript([
            { from: "system", text: "session restored — your prior conversation:" },
            ...event.messages.map((m) => ({
              from: m.role as "player" | "director",
              text: m.content,
            })),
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
        case "director_message":
          if (event.final) {
            setStreamingDirector((prev) => {
              const text = ((prev ?? "") + (event.chunk ?? "")).trim();
              if (text.length > 0) pushMsg({ from: "director", text });
              return null;
            });
            setWaitingDirector(false);
          } else {
            setStreamingDirector((prev) => (prev ?? "") + event.chunk);
          }
          break;
        case "regen_started":
          for (const a of event.assets) pendingRegen.current.add(a);
          pushMsg({
            from: "system",
            text: `generating ${event.assets.join(", ")} (~${event.estimatedSeconds}s)…`,
          });
          break;
        case "asset_ready": {
          const payload: AssetReadyPayload = {
            kind: event.key,
            version: event.version,
            urls: event.urls,
          };
          const debugLink = `/debug/${sessionId}`;
          console.log(`[asset_ready] ${event.key} v${event.version}`, {
            urls: event.urls,
            inspect: debugLink,
            firstUrl: event.urls[0],
          });
          const scene = phaserRef.current?.getPlayScene();
          if (!scene) {
            // Newer version of the same kind supersedes anything queued.
            pendingAssets.current.set(event.key, payload);
            pushMsg({
              from: "system",
              text: `asset_ready: ${event.key} v${event.version} (queued — scene still booting)`,
            });
            break;
          }
          applyAssetReady(scene, payload);
          break;
        }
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
    pushMsg({ from: "player", text: theme });
    wsRef.current?.send({ type: "set_theme", theme });
  };

  const sendChat = (text: string) => {
    if (waitingDirector) return;
    pushMsg({ from: "player", text });
    setStreamingDirector("");
    setWaitingDirector(true);
    wsRef.current?.send({ type: "chat", content: text });
  };

  const newTheme = () => {
    sessionStorage.removeItem("themegen-session");
    sessionStorage.removeItem("themegen-player-pos");
    window.location.reload();
  };

  return (
    <div className="app">
      <main className="canvas-wrap">
        {schema ? (
          <>
            <PhaserGame
              ref={phaserRef}
              schema={schema}
              onSchemaUpdated={setSchema}
              onSceneReady={handleSceneReady}
            />
            <HUD schema={schema} themeStatus={status} />
            <PopOverlay trigger={popTrigger} />
          </>
        ) : (
          <ThemePrompt onSubmit={submitTheme} status={status} errorMessage={errorMsg} />
        )}
      </main>
      <ChatPanel
        transcript={transcript}
        streamingDirector={streamingDirector}
        onSend={sendChat}
        onNewTheme={newTheme}
        canSend={!!schema && !waitingDirector}
        showNewThemeBtn={!!schema}
        newThemeDisabled={status === "generating"}
      />
    </div>
  );
}
