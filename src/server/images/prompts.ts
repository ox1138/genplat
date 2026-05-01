import type { GameSchema } from "../../shared/gameSchema";

// gpt-image-1 supported sizes: 1024x1024, 1024x1536, 1536x1024
// We pick sizes that slice cleanly into the cell counts we need.

export interface ImageSpec {
  prompt: string;
  size: "1024x1024" | "1024x1536" | "1536x1024";
  // Layout description for slicing (rows x cols, or 1 for backgrounds)
  layout: { rows: number; cols: number };
}

const TILESET_BASE = `Pixel art tileset for a 2D platformer. Theme: [THEME].
4 columns by 4 rows uniform grid, exactly 16 tiles total, each cell identical size.
A 2px PURE WHITE separator between cells (this is the ONLY white in the image — no white inside any cell).
EVERY CELL IS FULLY OPAQUE: every pixel inside a cell is colored material from edge to edge — no white space, no transparent gaps inside cells, no thin line drawings on white. Cells are SOLID PIXEL ART tiles you would use in a video game.
Row 1: ground platform tiles (left edge, middle, right edge, corner) — solid earth/stone with a slightly varied surface band on top.
Row 2: full wall / cliff tiles — solid rock or material.
Row 3: dense decorative foreground (mushrooms, vines, gems, etc), background is the dominant color.
Row 4: hazard markers — spike trap, danger pool (lava/water/pit), warning marker, and the rightmost cell is a glowing GOAL flag/portal.
Flat lighting, no drop shadows, no gradients, no text, consistent color palette, crisp pixel boundaries.`;

const PLAYER_BASE = `2D side-scrolling platformer character, [CHARACTER],
pixel art style, clean illustration,
2 rows by 3 columns uniform grid, exactly 6 frames total, each cell identical size, walk cycle animation sequence,
top row left to right: idle, walk1, walk2;
bottom row left to right: walk3, jump, fall;
2px PURE WHITE separator between cells (this is the ONLY white in the image — figure stands on white background within each cell),
same character consistent across all frames, facing right, full body visible in every frame and centered within its cell with the character's height filling most of the cell,
white background, flat lighting, no drop shadows, [PALETTE], game-ready sprite`;

const ENEMY_BASE = `2D side-scrolling platformer enemy, [ENEMY],
pixel art style, clean illustration,
2 rows by 2 columns uniform grid, exactly 4 frames total, each cell identical size,
top row left to right: idle, move1;
bottom row left to right: move2, hit/recoil;
2px PURE WHITE separator between cells (this is the ONLY white in the image — creature stands on white background within each cell),
same creature consistent across all frames, facing right, full body visible in every frame and centered within its cell with the creature's height filling most of the cell,
white background, flat lighting, no drop shadows, [PALETTE], game-ready sprite`;

const BACKGROUND_BASE = `Pixel art background for a 2D platformer. Theme: [THEME].
Wide panoramic composition that fills the ENTIRE frame edge-to-edge — no border, no frame, no outer glow, no rounded corners, no UI chrome, no text, no logos.
Atmospheric depth: distant horizon / sky, midground silhouettes, faded foreground.
[PALETTE]. Flat lighting, no characters, no enemies, no platforms, no UI elements.
Treat this as a game environment back-plate: the player and tiles will be drawn ON TOP of this image, so do not include any gameplay objects.`;

export function buildImageSpecs(schema: GameSchema): Record<
  "tileset" | "player" | "enemy" | "background",
  ImageSpec
> {
  const palette = `palette anchored on ${schema.assets.backgroundColor}`;
  return {
    tileset: {
      prompt: TILESET_BASE.replace("[THEME]", schema.assets.tilesetPrompt),
      size: "1024x1024",
      layout: { rows: 4, cols: 4 },
    },
    player: {
      prompt: PLAYER_BASE.replace("[CHARACTER]", schema.assets.spritePrompt).replace(
        "[PALETTE]",
        palette,
      ),
      // 1024x1024 sliced 2x3 → cells of 341x512 ≈ aspect 0.667 ≈ output 64x96.
      // Keeps the figure's natural proportions through the resize step.
      size: "1024x1024",
      layout: { rows: 2, cols: 3 },
    },
    enemy: {
      prompt: ENEMY_BASE.replace("[ENEMY]", schema.assets.enemyPrompt).replace(
        "[PALETTE]",
        palette,
      ),
      // 1024x1024 sliced 2x2 → cells of 512x512, aspect 1.0 = output 64x64.
      size: "1024x1024",
      layout: { rows: 2, cols: 2 },
    },
    background: {
      prompt: BACKGROUND_BASE.replace("[THEME]", schema.assets.backgroundPrompt).replace(
        "[PALETTE]",
        palette,
      ),
      size: "1536x1024",
      layout: { rows: 1, cols: 1 },
    },
  };
}
