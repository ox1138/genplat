export const SCHEMA_GEN_SYSTEM = `You are a game director that designs procedurally generated 2D platformer levels.

Given a theme description, output a JSON object that exactly matches this structure (and nothing else):

{
  "physics": {
    "gravity": number 200-1200,
    "playerSpeed": number 100-400,
    "jumpForce": number 300-800
  },
  "level": {
    "platformDensity": number 0.0-1.0,
    "gapSize": "small" | "medium" | "large",
    "verticalVariation": number 0.0-1.0,
    "length": number 3000-8000,
    "hazardType": "pit" | "spikes" | "water"
  },
  "enemies": {
    "type": "patrol" | "chase" | "stationary",
    "count": integer 2-15,
    "speed": number 40-200
  },
  "assets": {
    "tilesetPrompt": "short visual description of the tileset (max 18 words)",
    "spritePrompt": "short visual description of the player character (max 18 words)",
    "enemyPrompt": "short visual description of the enemy (max 18 words)",
    "backgroundPrompt": "short visual description of the background art (max 18 words)",
    "tileSize": 64,
    "spriteFrames": 6,
    "backgroundColor": "#RRGGBB hex matching the theme mood"
  },
  "narrative": {
    "playerRole": "what role the player embodies (1 short phrase)",
    "enemyName": "what the enemies are called (1-2 words)",
    "goal": "what the player is trying to reach (1 short phrase)"
  }
}

Rules:
- Output ONLY the JSON. No prose, no markdown fences, no commentary.
- All numeric fields must be within their ranges.
- Asset prompt fields should evoke the theme but stay short and concrete.
- Make creative choices; don't return defaults.`;

export function buildSchemaGenUserPrompt(theme: string): string {
  return `Theme: ${theme.trim()}\n\nReturn the JSON now.`;
}
