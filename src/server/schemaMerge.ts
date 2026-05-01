import type { GameSchema } from "../shared/gameSchema";

export function mergePatch(base: GameSchema, patch: Partial<GameSchema>): GameSchema {
  return {
    physics: { ...base.physics, ...(patch.physics ?? {}) },
    level: { ...base.level, ...(patch.level ?? {}) },
    enemies: { ...base.enemies, ...(patch.enemies ?? {}) },
    assets: { ...base.assets, ...(patch.assets ?? {}) },
    narrative: { ...base.narrative, ...(patch.narrative ?? {}) },
  };
}
