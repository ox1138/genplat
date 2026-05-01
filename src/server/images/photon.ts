import { PhotonImage, SamplingFilter, crop, resize } from "@cf-wasm/photon";

// Strict per-pixel threshold for background removal. Flood fill (any tolerance)
// destroyed sprites with white inner content (e.g. ghost robes) because the
// flood walks INTO the figure through near-white pixels. A strict threshold
// only kills the actual pure-white background and preserves any non-pure-white
// pixel — the AI's anti-aliased edges, white robes, white highlights all stay.
const WHITE_THRESHOLD = 248; // r,g,b each must be >= this for the pixel to die

export interface SliceSpec {
  rows: number;
  cols: number;
  outWidth: number;
  outHeight: number;
}

/** Slice a sheet into [rows*cols] PhotonImages, resized to canonical output dims. */
export function sliceAndResize(
  source: PhotonImage,
  spec: SliceSpec,
  removeBackground = true,
): PhotonImage[] {
  const sw = source.get_width();
  const sh = source.get_height();
  const cellW = Math.floor(sw / spec.cols);
  const cellH = Math.floor(sh / spec.rows);
  // Wider inner margin — gpt-image-2's "white separator" is fluffier than 4px,
  // and figures aren't always perfectly centered in their cell.
  const margin = Math.max(8, Math.floor(Math.min(cellW, cellH) * 0.04));

  console.log(
    `[photon] slicing ${sw}x${sh}, ${spec.rows}x${spec.cols} grid, cell=${cellW}x${cellH}, margin=${margin}, out=${spec.outWidth}x${spec.outHeight}, removeBg=${removeBackground}`,
  );

  const out: PhotonImage[] = [];
  for (let r = 0; r < spec.rows; r++) {
    for (let c = 0; c < spec.cols; c++) {
      const x = c * cellW + margin;
      const y = r * cellH + margin;
      const w = Math.max(1, cellW - margin * 2);
      const h = Math.max(1, cellH - margin * 2);
      const cell = crop(source, x, y, x + w, y + h);
      const cleaned = removeBackground ? strictThresholdTransparent(cell) : cell;
      const resized = resize(cleaned, spec.outWidth, spec.outHeight, SamplingFilter.Nearest);
      out.push(resized);
      if (cleaned !== cell) cell.free?.();
      cleaned.free?.();
    }
  }
  return out;
}

/**
 * Strict per-pixel threshold: pixels whose r/g/b are ALL ≥ WHITE_THRESHOLD
 * get alpha=0. No propagation, so internal whites in the sprite stay opaque.
 * Anti-aliased edges (typically rgb 200-240) survive and form a soft outline.
 */
export function strictThresholdTransparent(image: PhotonImage): PhotonImage {
  const w = image.get_width();
  const h = image.get_height();
  const px = image.get_raw_pixels();
  let cleared = 0;
  const total = (px.length / 4) | 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] >= WHITE_THRESHOLD && px[i + 1] >= WHITE_THRESHOLD && px[i + 2] >= WHITE_THRESHOLD) {
      px[i + 3] = 0;
      cleared++;
    }
  }
  console.log(
    `[photon] threshold ${w}x${h}: ${cleared}/${total} pixels cleared (${((cleared / total) * 100).toFixed(1)}%)`,
  );
  return new PhotonImage(px, w, h);
}

export function loadFromBytes(bytes: Uint8Array): PhotonImage {
  return PhotonImage.new_from_byteslice(bytes);
}

export function encodePng(image: PhotonImage): Uint8Array {
  return image.get_bytes();
}
