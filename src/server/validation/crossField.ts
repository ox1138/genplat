import type { GameSchema } from "../../shared/gameSchema";
import { GAP_PIXELS } from "../../shared/gameSchema";

export function applyCrossFieldRules(schema: GameSchema): GameSchema {
  const s: GameSchema = JSON.parse(JSON.stringify(schema));

  // High gravity + large gaps = unplayable. Tighten gap.
  if (s.physics.gravity > 800 && s.level.gapSize === "large") {
    s.level.gapSize = "medium";
  }

  // Ensure jump can clear the gap with safety margin.
  const maxGap = GAP_PIXELS[s.level.gapSize].max;
  const jumpDistance = (s.physics.jumpForce * s.physics.jumpForce) / (2 * s.physics.gravity);
  if (jumpDistance < maxGap * 1.2) {
    s.physics.jumpForce = Math.ceil(Math.sqrt(2 * s.physics.gravity * maxGap * 1.2));
    s.physics.jumpForce = Math.min(800, s.physics.jumpForce);
  }

  // Too many enemies on a tight level.
  const platformsEstimated = s.level.length / 200;
  const maxEnemies = Math.floor(platformsEstimated * 0.6);
  if (s.enemies.count > maxEnemies) {
    s.enemies.count = Math.max(0, maxEnemies);
  }

  return s;
}
