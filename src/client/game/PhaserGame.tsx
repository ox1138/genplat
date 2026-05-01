import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import Phaser from "phaser";
import { PlayScene } from "./scenes/PlayScene";
import type { GameSchema } from "../../shared/gameSchema";

interface Props {
  schema: GameSchema;
  onSchemaUpdated?: (s: GameSchema) => void;
  onSceneReady?: (scene: PlayScene) => void;
}

export interface PhaserGameHandle {
  getPlayScene(): PlayScene | null;
}

export const PhaserGame = forwardRef<PhaserGameHandle, Props>(function PhaserGame(
  { schema, onSchemaUpdated, onSceneReady },
  ref,
) {
  // Latest callback in a ref so we don't have to remount Phaser if the parent
  // re-renders with a new function identity.
  const onSceneReadyRef = useRef(onSceneReady);
  onSceneReadyRef.current = onSceneReady;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<Phaser.Game | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      getPlayScene() {
        const scene = gameRef.current?.scene.getScene("PlayScene") as PlayScene | undefined;
        return scene ?? null;
      },
    }),
    [],
  );

  useEffect(() => {
    if (!containerRef.current || gameRef.current) return;

    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: containerRef.current,
      backgroundColor: "#1e1e1e",
      scale: {
        mode: Phaser.Scale.RESIZE,
        width: "100%",
        height: "100%",
      },
      physics: {
        default: "arcade",
        arcade: {
          gravity: { x: 0, y: schema.physics.gravity },
          debug: false,
        },
      },
      scene: [PlayScene],
    });
    gameRef.current = game;
    game.scene.start("PlayScene", {
      schema,
      onSchemaUpdated,
      onReady: (scene: PlayScene) => onSceneReadyRef.current?.(scene),
    });

    // Phaser captures keys on `document`, so WASD/space typed into a text
    // input would also drive the player. Toggle scene keyboard off whenever
    // any input element holds focus, and back on when it's released.
    const isTextInputFocused = () => {
      const a = document.activeElement as HTMLElement | null;
      if (!a) return false;
      const tag = a.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || a.isContentEditable;
    };
    const syncKeyboardEnabled = () => {
      const shouldEnable = !isTextInputFocused();
      // Game-level KeyboardManager is what calls preventDefault() on captured
      // keys (SPACE, arrows). Disabling it lets the keystroke fall through to
      // the focused <input>. Scene-level plugin controls Key state updates.
      const mgr = game.input?.keyboard;
      if (mgr && mgr.enabled !== shouldEnable) {
        mgr.enabled = shouldEnable;
      }
      const scene = game.scene.getScene("PlayScene") as PlayScene | undefined;
      const kb = scene?.input?.keyboard;
      if (kb && kb.enabled !== shouldEnable) {
        kb.enabled = shouldEnable;
        if (!shouldEnable) kb.resetKeys();
      }
    };
    document.addEventListener("focusin", syncKeyboardEnabled);
    document.addEventListener("focusout", syncKeyboardEnabled);

    return () => {
      document.removeEventListener("focusin", syncKeyboardEnabled);
      document.removeEventListener("focusout", syncKeyboardEnabled);
      game.destroy(true);
      gameRef.current = null;
    };
    // Phaser is mounted once with the initial schema; subsequent changes flow
    // through PlayScene.applySchema / rebuildLevel via the handle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={containerRef}
      style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden" }}
    />
  );
});
