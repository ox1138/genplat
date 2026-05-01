import { z } from "zod";

export const GameSchemaZ = z.object({
  physics: z.object({
    gravity: z.number(),
    playerSpeed: z.number(),
    jumpForce: z.number(),
  }),
  level: z.object({
    platformDensity: z.number(),
    gapSize: z.enum(["small", "medium", "large"]),
    verticalVariation: z.number(),
    length: z.number(),
    hazardType: z.enum(["pit", "spikes", "water"]),
  }),
  enemies: z.object({
    type: z.enum(["patrol", "chase", "stationary"]),
    count: z.number(),
    speed: z.number(),
    canJump: z.boolean().optional(),
  }),
  assets: z.object({
    tilesetPrompt: z.string().min(1),
    spritePrompt: z.string().min(1),
    enemyPrompt: z.string().min(1),
    backgroundPrompt: z.string().min(1),
    tileSize: z.union([z.literal(32), z.literal(64)]),
    spriteFrames: z.number().int().positive(),
    backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  }),
  narrative: z.object({
    playerRole: z.string().min(1),
    enemyName: z.string().min(1),
    goal: z.string().min(1),
  }),
});

export const GameSchemaPatchZ = GameSchemaZ.deepPartial();

export type ValidatedSchema = z.infer<typeof GameSchemaZ>;
export type ValidatedPatch = z.infer<typeof GameSchemaPatchZ>;
