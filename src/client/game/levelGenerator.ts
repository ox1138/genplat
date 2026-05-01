import type { GameSchema } from "../../shared/gameSchema";
import { GAP_PIXELS } from "../../shared/gameSchema";

export interface PlatformSpec {
  x: number;
  y: number;
  width: number;
  tiles: number;
}

export interface EnemySpec {
  x: number;
  y: number;
  platformIndex: number;
}

export interface HazardSpec {
  x: number;
  y: number;
  width: number;
}

export interface GeneratedLevel {
  platforms: PlatformSpec[];
  enemies: EnemySpec[];
  hazards: HazardSpec[];
  goalX: number;
  goalY: number;
  spawnX: number;
  spawnY: number;
}

const TILE = 64;
const GROUND_Y = 480;
const MIN_PLATFORM_TILES = 2;
const MAX_PLATFORM_TILES = 5;
const VERTICAL_RANGE_PX = 160;

function rand(min: number, max: number) {
  return min + Math.random() * (max - min);
}

function maxJumpDist(jumpForce: number, gravity: number) {
  return (jumpForce * jumpForce) / (2 * gravity);
}

export function generateLevel(schema: GameSchema): GeneratedLevel {
  const { gapSize, verticalVariation, length, platformDensity } = schema.level;
  const gapBounds = GAP_PIXELS[gapSize];

  const platforms: PlatformSpec[] = [];
  const hazards: HazardSpec[] = [];

  let cursorX = 0;
  let lastY = GROUND_Y;

  // Starting platform — always grounded, generous width
  platforms.push({ x: 0, y: GROUND_Y, width: 6 * TILE, tiles: 6 });
  cursorX = 6 * TILE;

  while (cursorX < length - 8 * TILE) {
    const gap = rand(gapBounds.min, gapBounds.max);
    const tiles = Math.round(
      MIN_PLATFORM_TILES + rand(0, MAX_PLATFORM_TILES - MIN_PLATFORM_TILES) * Math.max(0.4, platformDensity),
    );
    const width = tiles * TILE;
    const yDelta = rand(-VERTICAL_RANGE_PX, VERTICAL_RANGE_PX) * verticalVariation;
    const y = clampY(lastY + yDelta);

    const x = cursorX + gap;

    // Optional hazard inside the gap
    if (Math.random() < 0.45) {
      hazards.push({ x: cursorX + gap * 0.2, y: GROUND_Y + 80, width: gap * 0.6 });
    }

    platforms.push({ x, y, width, tiles });
    cursorX = x + width;
    lastY = y;
  }

  // Final platform with goal
  const goalPlatform: PlatformSpec = {
    x: cursorX + 120,
    y: clampY(lastY - 40),
    width: 4 * TILE,
    tiles: 4,
  };
  platforms.push(goalPlatform);

  ensurePlayability(platforms, schema);

  // Place enemies on a subset of mid platforms based on enemies.count
  const eligible = platforms.slice(1, -1);
  const enemies: EnemySpec[] = [];
  const desired = Math.min(schema.enemies.count, eligible.length);
  const stride = desired > 0 ? Math.max(1, Math.floor(eligible.length / desired)) : 0;
  if (stride > 0) {
    for (let i = 0; i < eligible.length && enemies.length < desired; i += stride) {
      const p = eligible[i];
      enemies.push({
        x: p.x + p.width / 2,
        y: p.y - 64, // texture bottom at platform top so enemy lands cleanly
        platformIndex: platforms.indexOf(p),
      });
    }
  }

  const goal = platforms[platforms.length - 1];

  return {
    platforms,
    enemies,
    hazards,
    goalX: goal.x + goal.width / 2,
    goalY: goal.y - 32,
    spawnX: 96,
    spawnY: GROUND_Y - 96,
  };
}

function clampY(y: number) {
  return Math.min(640, Math.max(160, y));
}

export function ensurePlayability(platforms: PlatformSpec[], schema: GameSchema) {
  const dist = maxJumpDist(schema.physics.jumpForce, schema.physics.gravity);
  const maxGap = dist * 0.85;
  const maxHeightDelta = dist * 0.7;

  for (let i = 1; i < platforms.length; i++) {
    const prev = platforms[i - 1];
    const curr = platforms[i];
    const gap = curr.x - (prev.x + prev.width);
    const heightDelta = Math.abs(curr.y - prev.y);

    if (gap > maxGap) {
      curr.x = prev.x + prev.width + maxGap;
    }
    if (heightDelta > maxHeightDelta) {
      const sign = Math.sign(curr.y - prev.y) || -1;
      curr.y = prev.y + sign * maxHeightDelta;
    }
  }
}
