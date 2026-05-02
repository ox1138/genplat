import type { GameSchema, AssetKind } from "../../shared/gameSchema";
import type { TileCollider } from "../../shared/wireEvents";
import type { Env } from "../env";
import { buildImageSpecs } from "./prompts";
import { generateImage, OpenAIError } from "./openai";
import {
  detectContentBbox,
  detectGroundSurfaceY,
  encodePng,
  loadFromBytes,
  sliceAndResize,
} from "./photon";

// Canonical output dimensions per asset kind (matches Phaser physics calibration).
// Tiles intentionally skip flood-fill: the AI fills every cell with content,
// the 4px inner-margin crop already discards the white separator, and flood
// fill at any tolerance was eating anti-aliased dark edges that border white,
// leaving only outlines visible. Sprites still need flood-fill because the
// figure sits on a white field that has to become transparent.
const OUTPUT_DIMS: Record<AssetKind, { w: number; h: number; removeBg: boolean }> = {
  tileset: { w: 64, h: 64, removeBg: false },
  player: { w: 64, h: 96, removeBg: true },
  enemy: { w: 64, h: 64, removeBg: true },
  background: { w: 1280, h: 720, removeBg: false },
};

export interface AssetUploadResult {
  kind: AssetKind;
  version: number;
  urls: string[]; // public-facing /r2/... URLs the client can fetch
  // Per-tile colliders, parallel to `urls`. Only populated for `tileset`.
  colliders?: (TileCollider | null)[];
}

export async function generateAndUploadAssets(args: {
  schema: GameSchema;
  sessionId: string;
  version: number;
  kinds: AssetKind[];
  env: Env;
  onAssetReady: (result: AssetUploadResult) => void;
}): Promise<{ ok: AssetKind[]; failed: AssetKind[] }> {
  const { schema, sessionId, version, kinds, env, onAssetReady } = args;
  const specs = buildImageSpecs(schema);

  const ok: AssetKind[] = [];
  const failed: AssetKind[] = [];

  await Promise.all(
    kinds.map(async (kind) => {
      try {
        const spec = specs[kind];
        const bytes = await generateImage(spec.prompt, spec.size, env);
        const result = await processAndUpload({
          kind,
          bytes,
          rows: spec.layout.rows,
          cols: spec.layout.cols,
          sessionId,
          version,
          env,
        });
        onAssetReady(result);
        ok.push(kind);
      } catch (err) {
        if (err instanceof OpenAIError) {
          console.warn(`[pipeline] ${kind} OpenAI failed (${err.status}): ${err.message}`);
        } else {
          console.error(`[pipeline] ${kind} failed:`, err);
        }
        failed.push(kind);
      }
    }),
  );

  return { ok, failed };
}

async function processAndUpload(args: {
  kind: AssetKind;
  bytes: Uint8Array;
  rows: number;
  cols: number;
  sessionId: string;
  version: number;
  env: Env;
}): Promise<AssetUploadResult> {
  const { kind, bytes, rows, cols, sessionId, version, env } = args;
  const dims = OUTPUT_DIMS[kind];

  // Save the raw OpenAI bytes verbatim so /debug/:sessionId can show them
  // alongside the processed slices.
  const rawKey = `sessions/${sessionId}/raw/${kind}_v${version}.png`;
  await env.R2.put(rawKey, bytes, { httpMetadata: { contentType: "image/png" } });
  console.log(`[pipeline] ${kind} raw saved: ${rawKey} (${bytes.length}b)`);

  if (kind === "background") {
    const key = `sessions/${sessionId}/${kind}/v${version}/bg.png`;
    await env.R2.put(key, bytes, { httpMetadata: { contentType: "image/png" } });
    return { kind, version, urls: [`/r2/${key}`] };
  }

  const source = loadFromBytes(bytes);
  console.log(`[pipeline] ${kind} decoded: ${source.get_width()}x${source.get_height()}px`);
  let pieces;
  try {
    pieces = sliceAndResize(
      source,
      { rows, cols, outWidth: dims.w, outHeight: dims.h },
      dims.removeBg,
    );
  } finally {
    source.free?.();
  }

  const urls: string[] = [];
  const colliders: (TileCollider | null)[] = [];
  for (let i = 0; i < pieces.length; i++) {
    // Run pixel analysis for tileset rows we actually use before the image is
    // encoded/freed. Rows: 0 = ground, 1 = wall, 2 = decoration, 3 = hazard/goal.
    if (kind === "tileset") {
      const row = Math.floor(i / cols);
      try {
        if (row === 0) {
          const sy = detectGroundSurfaceY(pieces[i]);
          colliders.push({ x: 0, y: sy, w: dims.w, h: dims.h - sy });
        } else if (row === 3) {
          const bbox = detectContentBbox(pieces[i]);
          colliders.push(bbox);
        } else {
          colliders.push(null);
        }
      } catch (err) {
        console.warn(`[pipeline] tile ${i} collider analysis failed:`, err);
        colliders.push(null);
      }
    }

    const png = encodePng(pieces[i]);
    pieces[i].free?.();
    let key: string;
    if (kind === "tileset") {
      const r = Math.floor(i / cols);
      const c = i % cols;
      key = `sessions/${sessionId}/${kind}/v${version}/tile_${r}_${c}.png`;
    } else {
      key = `sessions/${sessionId}/${kind}/v${version}/frame_${i}.png`;
    }
    await env.R2.put(key, png, { httpMetadata: { contentType: "image/png" } });
    urls.push(`/r2/${key}`);
  }

  if (kind === "tileset") {
    console.log(
      `[pipeline] tileset colliders: ground[0..3]=${colliders
        .slice(0, 4)
        .map((c) => (c ? `y=${c.y},h=${c.h}` : "null"))
        .join(",")}; hazards[12..15]=${colliders
        .slice(12, 16)
        .map((c) => (c ? `${c.x},${c.y},${c.w}x${c.h}` : "null"))
        .join(",")}`,
    );
    return { kind, version, urls, colliders };
  }
  return { kind, version, urls };
}
