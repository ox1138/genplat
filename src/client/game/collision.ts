export type TileRole = "ground" | "wall" | "decoration" | "hazard";

export interface ColliderPreset {
  body: { width: number; height: number };
  offset: { x: number; y: number };
  trigger?: boolean;
}

export const TILE_COLLISION: Record<TileRole, ColliderPreset | null> = {
  ground: { body: { width: 64, height: 48 }, offset: { x: 0, y: 16 } },
  wall: { body: { width: 64, height: 64 }, offset: { x: 0, y: 0 } },
  decoration: null,
  hazard: { body: { width: 56, height: 56 }, offset: { x: 4, y: 4 }, trigger: true },
};

export const PLAYER_COLLISION: ColliderPreset = {
  body: { width: 32, height: 80 },
  offset: { x: 16, y: 8 },
};

export const ENEMY_COLLISION: ColliderPreset = {
  body: { width: 28, height: 56 },
  offset: { x: 18, y: 8 },
};

export function getRoleFromFrame(frameIndex: number): TileRole {
  const row = Math.floor(frameIndex / 4);
  switch (row) {
    case 0: return "ground";
    case 1: return "wall";
    case 2: return "decoration";
    case 3: return "hazard";
    default: return "decoration";
  }
}

export function frameForRole(role: TileRole, col: number = 0): number {
  const row = { ground: 0, wall: 1, decoration: 2, hazard: 3 }[role];
  return row * 4 + Math.min(Math.max(col, 0), 3);
}

export const GOAL_FRAME = frameForRole("hazard", 3);
