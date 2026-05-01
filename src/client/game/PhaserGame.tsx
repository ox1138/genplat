import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import Phaser from "phaser";
import { PlayScene } from "./scenes/PlayScene";
import type { GameSchema } from "../../shared/gameSchema";

interface Props {
  schema: GameSchema;
  onSchemaUpdated?: (s: GameSchema) => void;
}

export interface PhaserGameHandle {
  getPlayScene(): PlayScene | null;
}

export const PhaserGame = forwardRef<PhaserGameHandle, Props>(function PhaserGame(
  { schema, onSchemaUpdated },
  ref,
) {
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
    game.scene.start("PlayScene", { schema, onSchemaUpdated });

    return () => {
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
