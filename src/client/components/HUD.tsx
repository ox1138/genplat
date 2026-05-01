import type { GameSchema } from "../../shared/gameSchema";

interface Props {
  schema: GameSchema;
  themeStatus: "idle" | "generating" | "ready" | "error";
}

export function HUD({ schema, themeStatus }: Props) {
  const lines = [
    `theme: ${themeStatus === "generating" ? "generating..." : themeStatus}`,
    `gravity: ${schema.physics.gravity}`,
    `playerSpeed: ${schema.physics.playerSpeed}`,
    `jumpForce: ${schema.physics.jumpForce}`,
    `enemies: ${schema.enemies.count} (${schema.enemies.type})`,
    `hazard: ${schema.level.hazardType}`,
    `gap: ${schema.level.gapSize}`,
    `length: ${schema.level.length}`,
  ];
  return (
    <div className="hud">
      {lines.map((l) => (
        <div key={l}>{l}</div>
      ))}
    </div>
  );
}
