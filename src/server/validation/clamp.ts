import type { GameSchema } from "../../shared/gameSchema";
import type { ValidatedPatch, ValidatedSchema } from "./schema";

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function clampSchema(s: ValidatedSchema): GameSchema {
  return {
    physics: {
      gravity: clamp(s.physics.gravity, 200, 1200),
      playerSpeed: clamp(s.physics.playerSpeed, 100, 400),
      jumpForce: clamp(s.physics.jumpForce, 300, 800),
    },
    level: {
      platformDensity: clamp(s.level.platformDensity, 0.0, 1.0),
      gapSize: s.level.gapSize,
      verticalVariation: clamp(s.level.verticalVariation, 0.0, 1.0),
      length: clamp(s.level.length, 3000, 8000),
      hazardType: s.level.hazardType,
    },
    enemies: {
      type: s.enemies.type,
      count: clamp(Math.round(s.enemies.count), 0, 30),
      speed: clamp(s.enemies.speed, 0, 300),
      canJump: s.enemies.canJump ?? false,
    },
    assets: {
      tilesetPrompt: s.assets.tilesetPrompt,
      spritePrompt: s.assets.spritePrompt,
      enemyPrompt: s.assets.enemyPrompt,
      backgroundPrompt: s.assets.backgroundPrompt,
      tileSize: s.assets.tileSize,
      spriteFrames: clamp(Math.round(s.assets.spriteFrames), 4, 8),
      backgroundColor: s.assets.backgroundColor,
    },
    narrative: { ...s.narrative },
  };
}

export function clampPatch(p: ValidatedPatch): Partial<GameSchema> {
  const out: Partial<GameSchema> = {};
  if (p.physics) {
    out.physics = { ...p.physics } as GameSchema["physics"];
    if (p.physics.gravity !== undefined) out.physics.gravity = clamp(p.physics.gravity, 200, 1200);
    if (p.physics.playerSpeed !== undefined)
      out.physics.playerSpeed = clamp(p.physics.playerSpeed, 100, 400);
    if (p.physics.jumpForce !== undefined)
      out.physics.jumpForce = clamp(p.physics.jumpForce, 300, 800);
  }
  if (p.level) {
    out.level = { ...p.level } as GameSchema["level"];
    if (p.level.platformDensity !== undefined)
      out.level.platformDensity = clamp(p.level.platformDensity, 0.0, 1.0);
    if (p.level.verticalVariation !== undefined)
      out.level.verticalVariation = clamp(p.level.verticalVariation, 0.0, 1.0);
    if (p.level.length !== undefined) out.level.length = clamp(p.level.length, 3000, 8000);
  }
  if (p.enemies) {
    out.enemies = { ...p.enemies } as GameSchema["enemies"];
    if (p.enemies.count !== undefined)
      out.enemies.count = clamp(Math.round(p.enemies.count), 0, 30);
    if (p.enemies.speed !== undefined) out.enemies.speed = clamp(p.enemies.speed, 0, 300);
    if (p.enemies.canJump !== undefined) out.enemies.canJump = p.enemies.canJump;
  }
  if (p.assets) out.assets = { ...p.assets } as GameSchema["assets"];
  if (p.narrative) out.narrative = { ...p.narrative } as GameSchema["narrative"];
  return out;
}
