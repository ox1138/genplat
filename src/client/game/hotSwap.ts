import Phaser from "phaser";
import type { AssetKind } from "../../shared/gameSchema";
import type { TileCollider } from "../../shared/wireEvents";
import type { PlayScene } from "./scenes/PlayScene";
import { PLACEHOLDER_KEYS } from "./placeholders";

export interface AssetReadyPayload {
  kind: AssetKind;
  version: number;
  urls: string[];
  colliders?: (TileCollider | null)[];
}

/**
 * Versioned texture key — letting old textures linger for one second so any
 * sprite still rendering them doesn't flash blank during the swap.
 */
function key(kind: AssetKind, version: number, suffix: string): string {
  return `${kind}_v${version}_${suffix}`;
}

/** Kick off a Phaser load for every URL in the payload. Resolves when complete. */
export function loadAssetTextures(
  scene: Phaser.Scene,
  payload: AssetReadyPayload,
): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const keys: string[] = [];
    let queued = 0;
    let alreadyCached = 0;
    payload.urls.forEach((url, i) => {
      const k =
        payload.kind === "tileset"
          ? key("tileset", payload.version, `tile_${Math.floor(i / 4)}_${i % 4}`)
          : payload.kind === "background"
            ? key("background", payload.version, "bg")
            : key(payload.kind, payload.version, `frame_${i}`);
      keys.push(k);
      if (scene.textures.exists(k)) {
        alreadyCached++;
      } else {
        scene.load.image(k, url);
        queued++;
      }
    });
    console.log(
      `[load] ${payload.kind} v${payload.version}: queued=${queued}, alreadyCached=${alreadyCached}, sample-url=${payload.urls[0]}`,
    );
    if (queued === 0) {
      resolve(keys);
      return;
    }
    const errored: string[] = [];
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      try {
        scene.load.off(Phaser.Loader.Events.COMPLETE, onComplete);
        scene.load.off(Phaser.Loader.Events.FILE_LOAD_ERROR, onError);
        scene.events.off(Phaser.Scenes.Events.SHUTDOWN, onShutdown);
      } catch {
        /* scene may already be torn down */
      }
      if (timeoutId !== null) clearTimeout(timeoutId);
    };
    const onComplete = () => {
      cleanup();
      const hits = keys.filter((k) => scene.textures.exists(k)).length;
      console.log(
        `[load] ${payload.kind} v${payload.version}: complete — ${hits}/${keys.length} in cache, ${errored.length} errored`,
      );
      if (errored.length > 0) {
        console.error(`[load] ${payload.kind} errors:`, errored);
      }
      resolve(keys);
    };
    const onError = (file: Phaser.Loader.File) => {
      errored.push(`${file.key} (${file.src})`);
      console.warn(`❌ [load] file error: ${file.key} ← ${file.src}`);
    };
    // React StrictMode double-mounts the PhaserGame component in dev, which
    // destroys the first scene mid-flight — its load events never reach us.
    // SHUTDOWN fires synchronously during destroy, so reject early and let
    // the caller re-queue the payload for the next scene.
    const onShutdown = () => {
      cleanup();
      console.warn(`[load] ${payload.kind} v${payload.version}: scene shutdown — aborting`);
      reject(new Error("scene shutdown during load"));
    };
    scene.load.once(Phaser.Loader.Events.COMPLETE, onComplete);
    scene.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, onError);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, onShutdown);
    scene.load.start();
    timeoutId = setTimeout(() => {
      cleanup();
      reject(new Error("texture load timeout"));
    }, 20_000);
  });
}

/**
 * Apply newly-loaded textures to existing sprites in the scene. Pauses physics
 * for a frame to avoid mid-tick clipping, then schedules disposal of the
 * previous version's textures after a 1s grace period.
 */
export function swapTextures(
  scene: PlayScene,
  payload: AssetReadyPayload,
  loadedKeys: string[],
) {
  scene.physics.world.pause();
  try {
    if (payload.kind === "tileset") {
      // Use row-0 col-1 ("center fill") as the universal ground texture.
      const groundKey = loadedKeys[1] ?? loadedKeys[0];
      const hazardKey = loadedKeys[12] ?? groundKey; // row 3 col 0 — first hazard tile
      const goalKey = loadedKeys[15] ?? hazardKey; // row 3 col 3 — goal
      const groundCollider = payload.colliders?.[1] ?? payload.colliders?.[0] ?? null;
      const hazardCollider = payload.colliders?.[12] ?? null;
      const goalCollider = payload.colliders?.[15] ?? null;
      scene.swapTileset(groundKey, hazardKey, goalKey, {
        ground: groundCollider,
        hazard: hazardCollider,
        goal: goalCollider,
      });
    } else if (payload.kind === "player") {
      scene.swapPlayer(loadedKeys, payload.version);
    } else if (payload.kind === "enemy") {
      scene.swapEnemy(loadedKeys, payload.version);
    } else if (payload.kind === "background") {
      scene.swapBackground(loadedKeys[0]);
    }
  } finally {
    scene.time.delayedCall(0, () => scene.physics.world.resume());
  }

  // Drop previous version's textures after a 1s grace period
  scene.time.delayedCall(1000, () => {
    disposeOlderVersions(scene, payload.kind, payload.version);
  });
}

function disposeOlderVersions(scene: PlayScene, kind: AssetKind, currentVersion: number) {
  const tm = scene.textures;
  const prefix = `${kind}_v`;
  for (const k of Object.keys(tm.list)) {
    if (!k.startsWith(prefix)) continue;
    if (k.startsWith(`${prefix}${currentVersion}_`)) continue;
    if (Object.values(PLACEHOLDER_KEYS).includes(k as never)) continue;
    try {
      tm.get(k).destroy();
      tm.remove(k);
    } catch (err) {
      console.warn("texture cleanup failed for", k, err);
    }
  }
}
