import type { GameSchema } from "../../shared/gameSchema";
import type { PlayScene } from "./scenes/PlayScene";

/**
 * Decide whether a patch can be applied live (physics tweak, enemy speed) or
 * requires a full level rebuild (length, density, gap size, hazardType).
 */
export function applyPatchToScene(
  scene: PlayScene,
  current: GameSchema,
  patch: Partial<GameSchema>,
): GameSchema {
  const merged = mergeSchema(current, patch);

  const needsRebuild =
    patch.level !== undefined &&
    (patch.level.length !== undefined ||
      patch.level.platformDensity !== undefined ||
      patch.level.gapSize !== undefined ||
      patch.level.verticalVariation !== undefined ||
      patch.level.hazardType !== undefined);

  const enemyCountChanged = patch.enemies?.count !== undefined;

  if (needsRebuild || enemyCountChanged) {
    scene.rebuildLevel(merged);
  } else {
    scene.applySchema(merged);
  }
  return merged;
}

export function mergeSchema(base: GameSchema, patch: Partial<GameSchema>): GameSchema {
  return {
    physics: { ...base.physics, ...(patch.physics ?? {}) },
    level: { ...base.level, ...(patch.level ?? {}) },
    enemies: { ...base.enemies, ...(patch.enemies ?? {}) },
    assets: { ...base.assets, ...(patch.assets ?? {}) },
    narrative: { ...base.narrative, ...(patch.narrative ?? {}) },
  };
}
