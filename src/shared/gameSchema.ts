export type GapSize = "small" | "medium" | "large";
export type HazardType = "pit" | "spikes" | "water";
export type EnemyType = "patrol" | "chase" | "stationary";
export type TileSize = 32 | 64;
export type AssetKind = "tileset" | "player" | "enemy" | "background";

export interface GameSchema {
  physics: {
    gravity: number;
    playerSpeed: number;
    jumpForce: number;
  };
  level: {
    platformDensity: number;
    gapSize: GapSize;
    verticalVariation: number;
    length: number;
    hazardType: HazardType;
  };
  enemies: {
    type: EnemyType;
    count: number;
    speed: number;
    canJump?: boolean;
  };
  assets: {
    tilesetPrompt: string;
    spritePrompt: string;
    enemyPrompt: string;
    backgroundPrompt: string;
    tileSize: TileSize;
    spriteFrames: number;
    backgroundColor: string;
  };
  narrative: {
    playerRole: string;
    enemyName: string;
    goal: string;
  };
}

export const SCHEMA_BOUNDS = {
  physics: {
    gravity: { min: 200, max: 1200 },
    playerSpeed: { min: 100, max: 400 },
    jumpForce: { min: 300, max: 800 },
  },
  level: {
    platformDensity: { min: 0.0, max: 1.0 },
    verticalVariation: { min: 0.0, max: 1.0 },
    length: { min: 3000, max: 8000 },
  },
  enemies: {
    count: { min: 0, max: 30 },
    speed: { min: 0, max: 300 },
  },
} as const;

export const GAP_PIXELS: Record<GapSize, { min: number; max: number }> = {
  small: { min: 40, max: 90 },
  medium: { min: 80, max: 150 },
  large: { min: 140, max: 230 },
};

export const TEST_SCHEMA: GameSchema = {
  physics: { gravity: 600, playerSpeed: 220, jumpForce: 520 },
  level: {
    platformDensity: 0.7,
    gapSize: "medium",
    verticalVariation: 0.4,
    length: 5000,
    hazardType: "pit",
  },
  enemies: { type: "patrol", count: 6, speed: 80, canJump: false },
  assets: {
    tilesetPrompt: "stone temple ruins, mossy",
    spritePrompt: "wandering archaeologist with lantern",
    enemyPrompt: "spirit wisp",
    backgroundPrompt: "misty jungle ruins at dawn",
    tileSize: 64,
    spriteFrames: 6,
    backgroundColor: "#1e1e1e",
  },
  narrative: {
    playerRole: "explorer",
    enemyName: "wisp",
    goal: "reach the inner sanctum",
  },
};
