# ThemeGen Platformer — PRD
> Hackathon build. A 2D platformer where the player types a theme prompt at the start, and the game generates its own visual assets and gameplay parameters at runtime using AI. A persistent director agent chat panel lets the player negotiate live changes to the world mid-game. Built entirely on Cloudflare's developer platform.

---

## What we're building

A browser-based 2D platformer (Phaser.js) where:

1. Player types a theme prompt ("deep sea ruins, glowing coral")
2. Director agent translates it into a gameplay schema + image prompts
3. Workers AI generates tileset and sprite images in parallel
4. A WASM image Worker slices and processes assets, stores to R2
5. Game loads with placeholder assets immediately, hot-swaps as real assets arrive via WebSocket
6. Core loop: move right, jump, avoid enemies, reach the end
7. A side panel chat lets the player talk to the director agent mid-game — negotiate changes, the director confirms before acting, then patches the live schema

The game engine never knows what theme it's running. It reads a schema. The director fills and mutates the schema through conversation.

---

## Stack

| Layer | Tool |
|-------|------|
| Frontend | React + Phaser.js (embedded) |
| Game engine | Phaser 3 |
| Director chat UI | React side panel, persistent across gameplay |
| Worker / routing | Cloudflare Workers + Hono |
| Agent / state | Cloudflare Agents SDK + Durable Objects (SQLite) |
| **Image generation** | **OpenAI `gpt-image-2` via API** (one external dependency) |
| Image processing | `@cf-wasm/photon` in a Worker |
| Asset storage | Cloudflare R2 |
| Real-time | WebSocket via Durable Objects |
| LLM (schema gen + chat) | Workers AI — Llama via AI binding |

One external dependency (OpenAI for image generation only). Everything else is CF native — one `wrangler.jsonc`, one bill.

### Why OpenAI gpt-image-2 (not CF Workers AI for images)

We tested both Cloudflare options against the validated tileset prompt:

- **FLUX.2 Klein 9B:** failed — couldn't structure a 4x4 grid layout, results unusable
- **FLUX.2 [dev]:** rendered 16 beautiful complete cave scenes instead of 16 modular tiles. Misinterpreted "tileset" as "16 themed images" rather than "modular building blocks." Each cell had its own platforms, depth, and composition baked in. Unusable as game tiles.
- **gpt-image-2:** produced clean modular tiles with consistent palette, white separators, and proper grid structure on the first try

The instruction-following gap is too wide to bridge with prompt engineering. gpt-image-2 understands "game-ready tileset" semantically; FLUX models treat it as 16 themed images.

### Cost expectation

- gpt-image-2 at `quality: "medium"`: ~$0.04-0.07 per image
- 3 images per theme generation = **~$0.20 per full theme**
- Hackathon usage budget: trivial. Demo day: trivial.

---

## Architecture

```
Browser (React + Phaser)
  │
  ├─ Game canvas (left, ~75% width)
  │
  ├─ Director chat panel (right, ~25% width)
  │    Player message → WebSocket → DirectorAgent
  │    DirectorAgent response → WebSocket → chat panel
  │    On "executing" → schema patch applied → game updates live
  │
  └─ WebSocket ──► DirectorAgent (Durable Object)
                     │
                     ├─ SQLite: GameSchema + conversation history + asset state
                     │
                     ├─ On initial theme:
                     │    Workers AI Llama: theme → GameSchema JSON
                     │    OpenAI gpt-image-2: tileset, sprite, background (parallel)
                     │    ImageProcessor Worker (Photon) → R2 → asset_ready events
                     │
                     └─ On chat message:
                          Workers AI Llama (streaming): conversation + schema → director response + optional patch
                          If patch:
                            Validate + clamp inside DO
                            Apply to schema in SQLite
                            Decide: needs regen? or instant update?
                            Instant → schema_patch event to Phaser
                            Regen → fire OpenAI image calls → asset_ready events
```

The only external API call is to `api.openai.com/v1/images/generations`. Everything else stays inside Cloudflare's edge network.

---

## GameSchema

The Director Agent outputs this. Phaser reads it. Nothing else is hardcoded.

```typescript
type GameSchema = {
  physics: {
    gravity: number        // 200–1200
    playerSpeed: number    // 100–400
    jumpForce: number      // 300–800
  }
  level: {
    platformDensity: number  // 0.0–1.0
    gapSize: "small" | "medium" | "large"
    verticalVariation: number // 0.0–1.0
    length: number           // px, 3000–8000
    hazardType: "pit" | "spikes" | "water"
  }
  enemies: {
    type: "patrol" | "chase" | "stationary"
    count: number
    speed: number
  }
  assets: {
    tilesetPrompt: string    // fed to FLUX
    spritePrompt: string     // fed to FLUX
    backgroundPrompt: string
    tileSize: 32 | 64
    spriteFrames: number     // how many frames in sheet
    backgroundColor: string  // hex
  }
  narrative: {
    playerRole: string
    enemyName: string
    goal: string
  }
}
```

---

## Asset specifications (locked)

These are tested in Flora and confirmed working. Do not deviate without re-testing.

### Tileset
- **Generation:** 1:1 aspect, 1024x1024 (test) or 1920x1920 (production)
- **Layout:** 4x4 grid, 16 tiles total
- **Per-tile size after slicing:** resized to **canonical 64x64** before R2 upload
- **Background:** white, removed via flood fill from corners

### Character animation strip
- **Generation:** 2:1 aspect, 1024x512
- **Layout:** 6 frames horizontal: idle, walk1, walk2, walk3, jump, fall
- **Per-frame size after slicing:** resized to **canonical 64x96** before R2 upload
- **Facing:** right (Phaser default; flip via setFlipX for left)
- **Background:** white, removed via flood fill

### Background
- **Generation:** 16:9 or 21:9, 1024 wide minimum
- **Layout:** single image, no slicing
- **Stored full-resolution** in R2 — Phaser scales to fit viewport

### Why fixed canonical sizes matter
Phaser hitboxes and physics bodies are calibrated to specific dimensions. If a regenerated tileset returns 60x60 or 70x70 tiles instead of 64x64, collision detection breaks. Photon resizes every asset to canonical dimensions before storage — the game engine never sees variable sizes.

---

## Collision strategy — visuals decoupled from physics

The image generation is purely cosmetic. Collision shapes are determined by the tile's **role** (which row of the grid it came from), not by the image content. This is what makes the system work — assets can change radically while physics stays predictable.

### The principle

Tile at `row 1, col 0` could be cave stone with mushrooms on top, or volcanic rock with magma cracks, or temple steps with spirit wisps. The visuals don't matter for physics. What matters is that **row 1 is always a ground platform**. The prompt enforces this. The collision system relies on it.

### Collider presets

```typescript
const TILE_COLLISION = {
  // Row 1: ground platforms — solid surface, skip decorative top
  ground: { 
    body: { width: 64, height: 48 },
    offset: { x: 0, y: 16 }  // skip top 16px for mushrooms/grass/decoration
  },
  
  // Row 2: walls and cliffs — full solid block
  wall: { 
    body: { width: 64, height: 64 },
    offset: { x: 0, y: 0 }
  },
  
  // Row 3: decorative foreground — no collision, render only
  decoration: null,
  
  // Row 4: background details — no collision, parallax layer
  background: null
}
```

### Applied at tile placement

The procedural level generator knows tile roles because it places them by purpose:

```typescript
function placePlatform(scene, x, y, tileKey, frameIndex) {
  const role = getRoleFromFrame(frameIndex)  // row 0-3 → ground/wall/dec/bg
  const collision = TILE_COLLISION[role]
  
  const platform = scene.physics.add.sprite(x, y, tileKey, frameIndex)
  
  if (collision === null) {
    // Decorative — no physics body
    platform.body.enable = false
  } else {
    platform.body.setSize(collision.body.width, collision.body.height)
    platform.body.setOffset(collision.offset.x, collision.offset.y)
  }
  
  return platform
}
```

### Player and enemy hitboxes

Same pattern for the character sprite:

```typescript
const PLAYER_COLLISION = { 
  body: { width: 32, height: 80 },  // narrower than 64x96 frame
  offset: { x: 16, y: 8 }  // tight around the actual character body
}
```

The 64x96 character frame has whitespace around the figure. The collision body is 32x80 — narrower than the visible sprite — so the character feels responsive when squeezing through gaps. This is a standard platformer trick called "forgiving hitboxes."

### What this gives you

- Visuals can change radically (theme regen) — physics stays identical
- Procedural level generation works independently of which assets are loaded
- Hitboxes are predictable for testing and tuning
- No per-image collision detection needed (which would be expensive and unreliable)

### What could still go wrong

If gpt-image-2 generates a row 1 tile where the platform surface is unusually low (grass at the bottom of the cell instead of top), the ground collider preset will be visually wrong — player floats above the visual surface. 

Mitigation is in the prompt itself: row 1 explicitly specifies "solid ground platform tiles" with the platform on top. Validated in Flora across multiple themes — gpt-image-2 follows this consistently.

If a future theme breaks this assumption, the fix is prompt refinement, not collision logic refactoring. The architecture stays clean.

---

One DO per game session handles everything.

**DirectorAgent owns:**
- `schema: GameSchema` — current live game state
- `conversation: Message[]` — full chat history fed to Llama on each turn
- `assetState: Record<string, 'pending' | 'ready'>` — tracks what's generated
- WebSocket connections to all clients

```typescript
type Message = {
  role: 'player' | 'director'
  content: string
  patch?: Partial<GameSchema>  // only on director messages that triggered changes
  timestamp: number
}
```

SQLite schema (single table is fine for hackathon):
```sql
CREATE TABLE session (
  id TEXT PRIMARY KEY,
  schema TEXT,        -- JSON
  conversation TEXT,  -- JSON array
  asset_state TEXT,   -- JSON
  created_at INTEGER
);
```

---

## Director chat system

### The conversation model

The director is a persistent character with full context of the current schema and conversation history. It doesn't just execute commands — it negotiates.

**Example exchange:**

> **Player:** this is too easy, make it more dangerous
>
> **Director:** I can increase enemy count and tighten the gaps. Want me to keep the coral theme or shift the palette darker to match the mood?
>
> **Player:** keep the theme, just harder
>
> **Director:** Got it — bumping enemy count to 12, speed up, and narrowing the platforms. Executing now.
> *→ schema patch fires, level rebuilds, no image regen needed*

> **Player:** actually make it volcanic now
>
> **Director:** That's a full theme change — new tileset, new background, new sprite. Will take about 30 seconds. Current physics stay the same unless you want me to adjust. Go ahead?
>
> **Player:** yes
>
> **Director:** Generating your volcanic world now. Keep playing — it'll swap in when ready.
> *→ full image regen fires, assets swap on arrival*

### Director system prompt

```
You are the director of a procedurally generated platformer game. 
You have full knowledge of the current GameSchema and can change any field.

Current schema: {schema}

Rules:
- Chat naturally. Ask clarifying questions when the request is ambiguous.
- Always confirm before making large changes (full theme regen, difficulty spikes).
- Small changes (physics, enemy count) you can execute immediately after one confirmation.
- When you decide to act, include a JSON patch in your response.
- Prefer changes that don't require image regeneration. Use CSS filter suggestions for palette shifts where possible.
- Be concise. The player is mid-game. Don't over-explain.
- You have a personality — you're a slightly sardonic game director who enjoys making things harder.

Response format (always valid JSON):
{
  "message": "your response to the player",
  "patch": { ...partial GameSchema fields } | null,
  "requiresRegen": ["tileset", "sprite", "background"] | []
}
```

### Change classification

DirectorAgent classifies every patch before executing:

| Change type | Regen needed | Latency |
|-------------|-------------|---------|
| Physics (gravity, speed, jump) | None | Instant — Phaser updates live world |
| Enemy count / speed / pattern | None | Instant — respawn enemies from schema |
| Platform density / gap size | None | ~1s — level generator reruns |
| Background color | None | Instant — CSS background |
| Palette shift ("darker", "warmer") | Optional | Instant via CSS filter; regen in background if theme changes substantially |
| Full theme change | All three | 20-40s — placeholder stays, assets swap on arrival |
| Tileset only | Tileset | 10-20s |
| Character only | Sprite | 10-20s |

### Streaming responses — director feels alive

The director uses `stream: true` on every Workers AI call. Tokens arrive in the chat panel as they're generated. This turns 3-5 seconds of LLM latency into a feature: the director feels like it's thinking out loud, not stuck.

The pattern:
1. Player sends message
2. Director starts streaming response immediately ("Interesting choice, let me brew that volcanic theme...")
3. Full response completes with the JSON patch in a structured tail after a delimiter
4. WebSocket fires `schema_patch` and `regen_started` events after the message finishes streaming

The streaming text itself replaces a separate "typing" indicator. Don't add a typing dot animation on top of streaming text — that's redundant.

For complex changes that need image regen, the streaming message ends with something like "Generating now — assets will swap in when ready." The `regen_started` event fires immediately after. Player keeps playing. Assets land via `asset_ready` events when ready.

### Structured tail delimiter — keep dialogue and JSON separate

The director's response has two parts: conversational dialogue (streamed to player) and a JSON patch (parsed by the DO). Llama can ramble after the JSON, return malformed JSON, or include conversational text after the structured block. Mix these and you get garbage data.

The fix: explicit delimiter. The system prompt instructs the director to always end its response with:

```
###PATCH###
{
  "patch": { ... } | null,
  "requiresRegen": [...]
}
```

The DO splits the response on `###PATCH###`:
- Everything before the delimiter is streamed to the player as dialogue
- Everything after is parsed as JSON
- If JSON parsing fails, the validation layer catches it and the director gets an internal retry: "your last response was malformed, retry with valid JSON after ###PATCH###"

This separation also lets the streaming UI display only the dialogue portion. The player never sees JSON in the chat.

System prompt addition:
```
ALWAYS end your response with the line "###PATCH###" followed by valid JSON.
Never include text after the JSON block.
The dialogue portion (before ###PATCH###) is what the player sees.
The JSON portion (after ###PATCH###) is what the engine reads.
If you have nothing to change, use {"patch": null, "requiresRegen": []}.
```

### Validation layer — never trust the LLM

All patches from the director pass through a validation layer **inside the Durable Object** before being applied or broadcast.

```typescript
function validatePatch(raw: unknown): Partial<GameSchema> | null {
  // 1. Zod schema parse — reject malformed JSON
  const parsed = GameSchemaPatchSchema.safeParse(raw)
  if (!parsed.success) return null
  
  // 2. Clamp every numeric field to safe bounds
  const patch = parsed.data
  if (patch.physics?.gravity !== undefined) {
    patch.physics.gravity = clamp(patch.physics.gravity, 200, 1200)
  }
  if (patch.physics?.playerSpeed !== undefined) {
    patch.physics.playerSpeed = clamp(patch.physics.playerSpeed, 100, 400)
  }
  // ...all numeric fields
  
  // 3. Whitelist enum values
  if (patch.enemies?.type && !['patrol', 'chase', 'stationary'].includes(patch.enemies.type)) {
    delete patch.enemies.type
  }
  
  return patch
}
```

If validation fails entirely, the director gets an internal retry prompt: "your last response had invalid fields, try again with these constraints." The player never sees a crash, just maybe a slightly different director response.

**Retry has hard limits:**
- **Max 1 retry** — never open-ended loops
- **5-second timeout** on the retry — if no valid patch arrives, fall back to `{ patch: null }` and let the dialogue stand alone (player gets a director message but no game change)
- All raw LLM responses logged to console during dev — invaluable for debugging on demo day

This protects against:
- LLM returning strings where numbers expected
- Out-of-range values like `gravity: -1000` or `gravity: "super high"`
- Hallucinated fields that don't exist in the schema
- Player attempts to break the game through chat ("set gravity to infinity")
- Truncated streams that never produce `###PATCH###` delimiter
- Infinite retry loops on persistently malformed responses

### Cross-field validation — prevent unplayable schemas

Per-field clamping isn't enough. The director can produce a *valid* schema that's also *unplayable*: gravity 1100 + gapSize "large" = jumps too short to clear gaps. Each field is in range, but the combination breaks the game.

After per-field validation, run a cross-field pass:

```typescript
function validateCombination(schema: GameSchema): GameSchema {
  // High gravity needs achievable jumps
  if (schema.physics.gravity > 800 && schema.level.gapSize === 'large') {
    schema.level.gapSize = 'medium'
  }
  
  // Low jump force can't clear large gaps
  const jumpDistance = (schema.physics.jumpForce ** 2) / (2 * schema.physics.gravity)
  const maxGap = { small: 80, medium: 140, large: 220 }[schema.level.gapSize]
  if (jumpDistance < maxGap * 1.2) {
    // Bump jump force up to make level traversable
    schema.physics.jumpForce = Math.sqrt(2 * schema.physics.gravity * maxGap * 1.2)
  }
  
  // Too many enemies on tight platforms = chaos
  const platformsEstimated = schema.level.length / 200
  if (schema.enemies.count > platformsEstimated * 0.6) {
    schema.enemies.count = Math.floor(platformsEstimated * 0.6)
  }
  
  return schema
}
```

This runs after every patch, before the schema is committed and broadcast. The director might propose impossible combinations; cross-field validation makes them playable without telling the player.



```typescript
// Director chat response
{ type: 'director_message', message: string, patch: Partial<GameSchema> | null }

// Schema updated — Phaser applies instantly
{ type: 'schema_patch', patch: Partial<GameSchema> }

// Asset incoming
{ type: 'asset_ready', key: 'tileset' | 'sprite' | 'background', urls: string[] }

// Director is thinking
{ type: 'director_typing' }

// Regen started
{ type: 'regen_started', assets: string[], estimatedSeconds: number }
```

### Chat panel UI

- Fixed right sidebar, ~280px wide
- Game canvas resizes to fill remaining space
- Input always accessible — player shouldn't have to pause to chat
- Director messages show inline status: "executing..." → "done" when patch lands
- When regen fires, a subtle progress bar appears in the chat: "generating volcanic tileset..."
- Conversation persists for the whole session — player can scroll back

---

## Image pipeline detail

### OpenAI gpt-image-2 integration

All image generation goes through one helper function in the DirectorAgent DO:

```typescript
async function generateImage(
  prompt: string,
  size: '1024x1024' | '1024x512' | '1792x1024',
  env: Env
): Promise<Uint8Array> {
  const response = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'gpt-image-2',
      prompt,
      size,
      quality: 'medium',  // not 'high' — saves ~10s, identical at 64x64 game scale
      n: 1
    })
  })
  
  if (!response.ok) {
    throw new Error(`OpenAI image gen failed: ${response.status}`)
  }
  
  const json = await response.json()
  const b64 = json.data[0].b64_json
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0))
}
```

The DO calls `generateImage` three times in parallel for tileset, sprite, and background. Each result hands off to the ImageProcessor Worker (Photon) for slicing and R2 upload.

`OPENAI_API_KEY` lives in Worker secrets via `wrangler secret put OPENAI_API_KEY`.

### Latency expectation

- gpt-image-2 at `quality: medium`: ~8-15s per image
- 3 parallel calls = 8-15s total (parallel, not sequential)
- Photon processing + R2 upload: ~1-2s
- **Total wait time: 10-17 seconds** before all assets are live in the game

The Unity dev environment placeholder + streaming director chat covers this wait completely. Player never sees a loading screen.

### Tileset
- Generated at 1:1 ratio, **2048x2048** (gpt-image-2 native max)
- Worker receives PNG bytes
- Photon slices at the grid step: `crop(col * cellSize, row * cellSize, cellSize, cellSize)`
- **Each tile resized to canonical 64x64** — non-negotiable for Phaser physics consistency
- **Resize must use nearest-neighbor interpolation** — bilinear filtering blurs the pixel art aesthetic. In Photon: `SamplingFilter.Nearest`
- Background removal via flood fill (see below)
- Each tile saved to R2: `sessions/{id}/tiles/v{version}/tile_{row}_{col}.png`
- Emit: `{ type: 'asset_ready', key: 'tileset', version: N, tiles: [...urls] }`

### Character sprite sheet
- Generated at 2:1 ratio (gpt-image-2 supports custom dimensions, e.g. **2048x1024**)
- Photon slices into 6 equal-width frames
- **Each frame resized to canonical 64x96** with nearest-neighbor before storage
- Background removal via flood fill
- Saved to R2: `sessions/{id}/sprite/v{version}/frame_{n}.png`
- Emit: `{ type: 'asset_ready', key: 'sprite', version: N, frames: [...urls] }`

### Background
- Single image at 16:9 ratio (e.g. **1792x1024**), no slicing
- Stored full-resolution to R2: `sessions/{id}/bg/v{version}.png`
- Emitted ready immediately after upload

### Background removal — flood fill from corners with padding

Image gen outputs aren't pure white pixel-perfect — they're *near* white with subtle gradients and anti-aliasing. A naive threshold approach (any pixel within 5% of white → transparent) damages legitimate white pixels inside the character (eye highlights, glow effects, teeth, lantern light).

The right approach: flood fill alpha removal starting from the four corners.

**Critical: pad the image with 1px of transparent pixels on all sides before flood fill begins.**

Why padding matters: if the character touches the edge of the frame (a tall hat at the top, a wide cape at the side), the flood from the corner can get blocked by the character's silhouette, leaving regions of white background unremoved. Padding gives the flood a guaranteed continuous path around the entire sprite.

```
1. Pad image: add 1px transparent border around all four edges
2. Start flood from each corner pixel (0,0), (w,0), (0,h), (w,h)
3. Mark pixel as transparent if within tolerance of white
4. Recursively check all 4-connected neighbors
5. Stop at any pixel outside white tolerance — this is the character edge
6. Internal white pixels (not connected to corners via white path) are preserved
7. Crop the 1px padding before final resize
```

Photon doesn't have a native flood fill but it's straightforward to implement with `get_pixel` / `set_pixel` operations. Tolerance set around 15-20 RGB units to handle anti-aliased edges without leaving fringing.

### Hot-swap pattern in Phaser

Phaser's texture cache doesn't replace existing textures cleanly. Use versioned keys, and explicitly destroy old textures to free GPU memory:

```typescript
// On asset_ready event
const newKey = `tileset_v${version}`
this.load.image(newKey, url)
this.load.once('complete', () => {
  // Pause physics for the swap frame to prevent visible jank
  this.physics.world.pause()
  
  // Update all platform sprites to use new texture
  this.platforms.children.iterate((platform) => {
    platform.setTexture(newKey, getTileFrame(platform))
  })
  
  // Resume on next frame
  this.time.delayedCall(0, () => this.physics.world.resume())
  
  // Free old texture's GPU memory after 1s
  // remove() alone sometimes leaves WebGL texture resident — explicitly destroy
  const oldKey = `tileset_v${version - 1}`
  setTimeout(() => {
    const oldTex = this.textures.get(oldKey)
    if (oldTex) {
      oldTex.destroy()
      this.textures.remove(oldKey)
    }
  }, 1000)
})
this.load.start()
```

The 1-frame physics pause prevents the player from sliding or falling through platforms during the texture swap. Imperceptible at 60fps. Without it, a swap of dozens of platform sprites mid-physics-tick can cause visible jitter or rare clipping bugs.

This matters: a session with 10+ theme regenerations will accumulate hundreds of MB of unused textures on the GPU without explicit destroy calls. Player taps on the game start to feel laggy, frame drops, eventually a crash on lower-end machines.

Because tile dimensions are locked at canonical sizes, hitboxes don't desync. The visual updates, the physics doesn't move.

### Timing expectation
All three image gen calls fire in parallel. Total wait 10-17s. Game runs on Unity dev environment placeholder until assets arrive.

### Per-session regen lock

Player can spam "make it volcanic" → "make it underwater" → "make it forest" rapid-fire. Without a lock, this triggers 3 concurrent image generations costing $0.60+, confuses asset state (which version is current?), and floods the WebSocket with overlapping `asset_ready` events.

The DirectorAgent enforces a single in-flight regen per session:

```typescript
class DirectorAgent {
  private regenInFlight = false
  private regenStartedAt = 0
  
  async handleRegenRequest(patch: GameSchema) {
    if (this.regenInFlight) {
      // Tell the director to acknowledge but defer
      return this.streamMessage(
        "Already brewing the last change — give me a sec before the next one."
      )
    }
    
    this.regenInFlight = true
    this.regenStartedAt = Date.now()
    
    try {
      await this.generateAssets(patch)
    } finally {
      this.regenInFlight = false
    }
  }
}
```

The director's response acknowledges the player's request without firing the generation. Player can keep playing, retry the request once the current regen completes. Cooldown is implicit — a regen takes 10-17s, so the lock naturally rate-limits to one every ~15s.

### Worker CPU budget

CF Workers have a default 50ms CPU limit per request (extendable on paid tier with `cpu_ms` config). Flood fill on a 2048x2048 image can blow this budget — millions of pixels checked, recursive operations.

**Mitigation: split the pipeline into per-asset Worker invocations.**

Instead of one Worker handling tileset + sprite + background, fire three separate Worker calls (one per asset type). Each gets its own CPU budget. Photon work for a single 2048x2048 image with flood fill + slicing + resize stays comfortably under 50ms.

```typescript
// In DirectorAgent — fire three independent processing requests
const [tilesetResult, spriteResult, bgResult] = await Promise.all([
  env.IMAGE_PROCESSOR.process({ type: 'tileset', bytes: tilesetBytes }),
  env.IMAGE_PROCESSOR.process({ type: 'sprite', bytes: spriteBytes }),
  env.IMAGE_PROCESSOR.process({ type: 'background', bytes: bgBytes })
])
```

Each invocation is a separate Worker request → separate CPU budget → no throttling. Adds maybe 50-100ms of overhead from the additional Worker calls but eliminates the timeout risk entirely.

**Also: downscale before flood fill.** A 2048x2048 image has 4M pixels to flood. After slicing and before flood fill, we're already working with smaller chunks (512x512 per tile cell, 341x512 per sprite frame). Run flood fill at slice resolution, not full image resolution. Cuts CPU time by ~16x.

### Wrangler config — secret and DO bindings

The `OPENAI_API_KEY` secret must be available to the namespace where the `DirectorAgent` runs. Both the worker entry point and the DO class need access to the same env. This means the DO must be in the same script as the worker that holds the secret, OR explicitly bound to the namespace.

```jsonc
// wrangler.jsonc
{
  "name": "themegen-platformer",
  "main": "src/server/index.ts",
  "compatibility_date": "2025-01-01",
  "compatibility_flags": ["nodejs_compat"],
  
  "ai": { "binding": "AI" },
  
  "durable_objects": {
    "bindings": [
      { "name": "DIRECTOR", "class_name": "DirectorAgent" }
    ]
  },
  
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["DirectorAgent"] }
  ],
  
  "r2_buckets": [
    { "binding": "ASSETS", "bucket_name": "themegen-assets" }
  ]
  
  // OPENAI_API_KEY set via: wrangler secret put OPENAI_API_KEY
  // Available to env in both worker and DO automatically
}
```

The DO class is exported from `src/server/index.ts` so it shares the worker's env. No separate secret binding needed — secrets are namespace-scoped.

### Demo day fallback — guaranteed POP

If OpenAI fails (API down, rate limit, network), the demo cannot fall apart. Pre-cache 4 themed asset sets in R2 at known paths:

```
sessions/static/volcano/v1/tiles/...
sessions/static/cave/v1/tiles/...  
sessions/static/forest/v1/tiles/...
sessions/static/sci-fi/v1/tiles/...
```

The `generateImage` function wraps every OpenAI call with a fallback:

```typescript
async function generateAssetsWithFallback(
  schema: GameSchema,
  sessionId: string,
  env: Env
) {
  try {
    return await generateAndProcessAssets(schema, sessionId, env)
  } catch (error) {
    console.error('OpenAI generation failed, using fallback', error)
    
    // Pick closest pre-cached theme based on schema keywords
    const fallbackTheme = pickFallbackTheme(schema.assets.tilesetPrompt)
    
    // Emit asset_ready events pointing to static R2 paths
    // The POP transition fires identically — player can't tell
    return emitFallbackAssets(fallbackTheme, env)
  }
}
```

The director can mention it ("ran into a generation hiccup, using my volcano stash instead — still works") or stay silent. Either way the POP fires, the demo continues.

This is the most important resilience mechanism. Build it day 4, not day 5.

---

## Placeholder state — the Unity dev environment aesthetic

The game must be playable the instant the theme is submitted. The placeholder state isn't a loading screen — it's a deliberate visual. It looks like you're playing inside a game engine before it's been skinned.

### Visual language

- **Background:** dark editor grey (`#1e1e1e`) with a subtle infinite grid overlay — thin lines, slightly lighter grey, same feel as Unity's scene view
- **Tiles / platforms:** flat grey boxes with a white 1px border and faint grid subdivisions drawn on them. Corner markers like Unity's transform handles. A small label on each: `platform_04`, `hazard_01`
- **Player character:** a custom-drawn capsule-shaped placeholder — not a rectangle. White fill, grey outline, a small directional arrow showing facing direction. Looks like a Unity character controller gizmo. Has a label floating above: `player`
- **Enemies:** orange capsules (Unity's default gizmo color for non-player objects). Labeled `enemy_01`, `enemy_02`
- **Hazards:** red zones with diagonal stripes, labeled `hazard`
- **Goal:** a green outlined rectangle, labeled `goal`
- **UI overlay:** small top-left HUD in monospace font showing live schema values as they come in — `gravity: 600`, `enemies: 8`, `theme: generating...`

Everything feels like an engineer's debug view of the game. It's immediately readable as intentional — this is the engine, the theme hasn't loaded yet.

### The POP transition

When all assets are ready, the swap is not a fade. It's a **POP**.

Sequence (total ~600ms):
1. Screen flashes white for 2 frames
2. A brief full-screen CRT-style scanline effect sweeps top to bottom (~200ms)
3. All assets swap simultaneously — tiles, character, background, enemies — in a single frame
4. A subtle screen shake (3px, 150ms) lands the moment
5. Particle burst from the player position — colour-matched to the new theme palette

The contrast between the clinical dev environment and the sudden full-colour world is the moment. It should feel like the game just got born.

### Mid-game re-theme POP

When the director triggers a full theme regen mid-run, same transition fires when assets are ready. Player keeps moving through the scanline. The world changes around them without pausing.

For partial updates (tileset only, background only), a lighter version: brief white flash on the affected layer only, no screen shake.

---

## Procedural level generator

Written once, reads from GameSchema. Not AI-generated per run — algorithmic.

```
Input: platformDensity, gapSize, verticalVariation, length, hazardType
Output: array of { x, y, width } platform objects + hazard positions

Algorithm:
  cursor = 0
  while cursor < length:
    gap = random(gapMin, gapMax)  // from gapSize param
    platform_width = random(80, 200) * platformDensity
    platform_y = clamp(lastY + random(-100, 100) * verticalVariation, MAX_DELTA)
    place platform at cursor + gap
    maybe place enemy on platform (based on enemies.count)
    maybe place hazard in gap (based on hazardType)
    cursor += gap + platform_width
```

### Playability guarantees

The generator can produce unfair levels — platforms placed too high to reach, gaps wider than max jump distance. Two clamps fix this:

**Vertical delta clamp:**
Calculate max reachable height from physics: `maxJumpHeight = (jumpForce^2) / (2 * gravity)`. Cap any platform's y-delta from the previous platform to 80% of that value. Player can always reach the next platform.

**Path validation pass:**
After generation, walk the platform list and verify each gap is jumpable given physics. If not, either narrow the gap or raise the next platform. This is a single pass, not iterative — runs in milliseconds.

```typescript
function ensurePlayability(platforms: Platform[], physics: Physics): Platform[] {
  const maxJumpDist = (physics.jumpForce ** 2) / (2 * physics.gravity)
  const maxJumpHeight = maxJumpDist * 0.8  // safety margin
  
  for (let i = 1; i < platforms.length; i++) {
    const prev = platforms[i - 1]
    const curr = platforms[i]
    const gap = curr.x - (prev.x + prev.width)
    const heightDelta = Math.abs(curr.y - prev.y)
    
    if (gap > maxJumpDist * 0.9) {
      // Pull current platform closer
      curr.x = prev.x + prev.width + maxJumpDist * 0.85
    }
    if (heightDelta > maxJumpHeight) {
      // Constrain vertical change
      curr.y = prev.y + Math.sign(curr.y - prev.y) * maxJumpHeight
    }
  }
  
  return platforms
}
```

This is maybe 60 lines for the generator + 30 for the playability pass. Write it day one, tune with test schemas before AI is wired in.

---

## Build order

### Day 1 — Core game, no AI
- [ ] Phaser shell: player, platforms, basic enemy, goal
- [ ] Hardcoded test GameSchema
- [ ] Procedural level generator reading schema
- [ ] **Playability pass** — gap and height delta clamping based on physics
- [ ] Unity dev environment placeholder (grid, gizmos, labels, monospace HUD)
- [ ] Confirm: playable game end to end

### Day 2 — CF infrastructure + schema generation
- [ ] Wrangler config: DO, R2, Workers AI binding
- [ ] `wrangler secret put OPENAI_API_KEY` — set up secret
- [ ] DirectorAgent DO with WebSocket
- [ ] Workers AI Llama call: theme string → GameSchema JSON
- [ ] Zod validation + clamp layer
- [ ] **Cross-field validation pass** (gravity vs gap size, jump force vs gap distance)
- [ ] Schema delivered to Phaser via WebSocket, game rebuilds level

### Day 3 — Director chat panel
- [ ] Chat UI sidebar (React), WebSocket connected to DirectorAgent
- [ ] Director system prompt with schema context + `###PATCH###` delimiter rules
- [ ] **Streaming** Llama conversation loop: tokens flow to chat instantly
- [ ] **5s timeout + max 1 retry** on malformed responses
- [ ] Instant patch types working: physics, enemies, level params
- [ ] schema_patch event → Phaser applies live
- [ ] Validation layer integrated — director can't break game

### Day 4 — Image pipeline (OpenAI) + demo insurance
- [ ] OpenAI `gpt-image-2` integration: tileset, sprite, background calls in parallel
- [ ] **Per-session regen lock** — director defers if generation in flight
- [ ] **Split Worker calls** — one per asset type to stay within CPU budget
- [ ] `@cf-wasm/photon` Worker: slice → flood fill (with 1px padding, at slice resolution) → nearest-neighbor canonical resize → R2 upload
- [ ] Versioned texture keys with explicit `.destroy()` on old versions
- [ ] **Physics pause for 1 frame** during texture swap
- [ ] asset_ready WebSocket events
- [ ] **POP transition** — white flash, scanline sweep, screen shake, particle burst
- [ ] Director triggers regen correctly based on change classification
- [ ] **Pre-cache 3-4 fallback theme asset sets in R2** (most important demo insurance)
- [ ] Try/catch around OpenAI calls — fall through to fallback assets on failure

### Day 5 — Polish + demo prep
- [ ] Theme input UI (pre-game screen)
- [ ] Unity environment → POP transition feels good
- [ ] Chat panel streaming animation polished
- [ ] 3-4 test themes + chat flows confirmed working end to end
- [ ] Raw LLM response logging in place for live debugging
- [ ] Deploy to workers.dev

---

## Constraints and known risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| Tile edges don't match between adjacent tiles | Visible seams on ground | Prompt for natural-edge tiles; overlap tiles slightly in Phaser |
| Threshold background removal damages internal whites | Eyes, glow effects, lantern light disappear | **Flood fill from corners** — preserves internal white pixels |
| Character touches frame edge, flood fill blocked | Background pixels left undeleted | **1px transparent padding before flood fill** — guarantees continuous flood path |
| Bilinear resize blurs pixel art | Assets look soft, not crisp | **Nearest-neighbor interpolation** in Photon (`SamplingFilter.Nearest`) |
| Image gen returns slightly varied tile dimensions | Phaser hitboxes desync after regen | **Photon resizes every asset to canonical dimensions** before R2 upload |
| Generated tile visuals don't match collision presets | Player floats above grass / clips through walls | **Collision is by tile role (row index), not image content.** Prompt enforces row 1 = ground on top. Validated in Flora. |
| Llama returns text after JSON or malformed JSON | Patch parse fails silently | **`###PATCH###` delimiter** — split on it, only parse the tail |
| Stream truncates before `###PATCH###` arrives | Director appears to act but nothing changes | **Hard timeout (5s) + max 1 retry** → fall back to `{ patch: null }` |
| Per-field clamp passes but combo unplayable | High gravity + large gaps = stuck level | **Cross-field validation pass** — adjusts conflicting fields before commit |
| Random platform placement produces unreachable jumps | Player gets stuck, demo embarrassment | **Playability pass** clamps gap and height delta to physics-derived limits |
| Phaser texture swap mid-physics-tick | Visible jitter or clipping during regen | **Pause physics for 1 frame** during the texture swap |
| Phaser texture remove leaves WebGL texture resident | GPU memory bloat over long sessions | **Explicit `texture.destroy()`** before remove, after 1s grace period |
| Player spams regen requests | Multiple parallel generations, $0.60+ cost burst | **Per-session lock** — director defers requests during in-flight regen |
| Photon flood fill blows Worker CPU budget | 50ms timeout on full-res image | **Split pipeline (one Worker call per asset)** + flood fill at slice resolution, not full image |
| 10-17s generation feels long | Player confusion | Streaming director responses + Unity dev environment fills the wait |
| Director Llama returns invalid JSON or out-of-range values | Game crashes | **Zod validation + clamp to bounds** inside DO before applying patch |
| Player attempts to break game via chat | "Set gravity to -1000" | Validation layer rejects/clamps; director can't bypass |
| OpenAI API key exposed | Bill explosion | `wrangler secret put OPENAI_API_KEY` — never in code, never in client |
| OpenAI rate limit hit during demo | Generation fails | **Pre-cached fallback themes** in R2; try/catch in `generateImage` falls through automatically |
| OpenAI API down during demo | Total failure | Same fallback path — POP transition fires identically with cached assets |
| OpenAI cost runaway from open-ended chat | Unexpected bill | DO regen lock + 60s cooldown |
| DO WebSocket drops during generation | Client misses asset_ready | Client reconnect + DO re-emits all ready assets on reconnect |
| LLM response latency feels dead | Empty chat for 3-5s | **Stream tokens** — director starts "talking" instantly |
| Player and director talking past each other | Confusing UX | Keep conversation history short (last 10 messages); system prompt emphasises brevity |

---

## What's out of scope for hackathon

- Persistence / save states
- Leaderboards
- Character animation beyond basic frames
- Sound generation
- Mobile layout
- User accounts
- Director memory across sessions
- Multiple players

---

## Phase 2 — what becomes possible after the hackathon

These aren't stretch goals. They're the real product once the core loop is proven.

### Multiple levels with schema progression
Each level gets its own schema. The director manages a `levels[]` array — each entry is a full GameSchema. Level 1 is the player's original theme. The director can introduce level 2 as a narrative continuation or a full theme break. Assets are generated per-level and cached to R2.

The interesting design question: does each level get a fresh POP transition? Does the director tease the next level in chat before it loads? That's where it gets genuinely novel.

### Director-driven mid-level acts
The single level splits into acts the director controls. Player crosses a trigger at the level midpoint — director fires a schema patch without being asked. Gravity shifts, new enemy type spawns, background darkens. The world reacts to where you are, not just what you asked for.

Director has a `triggers[]` array in the schema: `{ atX: 2500, patch: {...}, message: "you've reached the inner sanctum" }`. These fire automatically as the player scrolls right.

### Adaptive difficulty without the player asking
Director monitors player state (deaths, time alive, enemies killed) broadcast from Phaser. If the player dies 3 times in 30 seconds, director nudges difficulty down unprompted. If they're breezing through, it narrows gaps. Makes the game feel alive even without explicit chat.

### Sound generation
Workers AI has text-to-speech (Deepgram). The director could narrate moments, or describe the theme as ambient audio texture. Longer term: generate theme music via an external model, store to R2, stream via Cloudflare Stream.

### Shareable worlds
Every session schema is stored in the DO. Give it a short URL. Other players load your theme, play your world, can chat with the director to modify it. Their changes fork a new session — the original is preserved.

### The director as a character with memory
Right now the director forgets everything when the session ends. With KV persistence keyed to a user ID, the director remembers your preferences across sessions. "You always go darker when things get hard" — that kind of continuity makes it feel less like a tool and more like a collaborator.

---

## Tested prompts (validated in Flora)

These are the working prompts. Use as-is, swap `[THEME]` with the player input.

### Tileset prompt
```
2D side-scrolling platformer tileset, [THEME],
pixel art style, clean illustration,
4 columns x 4 rows uniform grid layout,
each cell is identical size with 2px white border separator,
total image 1920x1920 pixels,
flat lighting, no drop shadows, no gradients,
row 1: solid ground platform tiles (left cap, center fill, right cap, corner piece),
row 2: wall and cliff tiles,
row 3: decorative foreground elements,
row 4: background detail tiles,
consistent color palette, consistent pixel density,
game-ready assets
```
Settings: 1:1, 1K (or higher in production)

### Character animation strip prompt
```
2D side-scrolling platformer character, [CHARACTER DESCRIPTION],
pixel art style, clean illustration,
6 frames horizontal strip, walk cycle animation sequence,
frames left to right: idle, walk1, walk2, walk3, jump, fall,
each frame identical size, 2px white border separator between frames,
same character consistent across all frames, facing right,
full body visible in every frame, white background,
flat lighting, no drop shadows,
[PALETTE DESCRIPTION], 
game-ready sprite
```
Settings: 2:1, 1K

### Background prompt
```
2D side-scrolling platformer background, [THEME],
pixel art style, parallax-ready,
panoramic horizontal composition, 
atmospheric depth with foreground, midground, background layers,
[PALETTE DESCRIPTION],
flat lighting, no characters, no UI elements,
game-ready environment art
```
Settings: 16:9 or 21:9, 1K

### Validation results from Flora testing
- Tileset (bioluminescent cave theme): 16/16 tiles usable, palette consistent, white background clean ✓
- Character animation: 6/6 frames, character identity holds across all frames, walk cycle reads correctly ✓
- Multi-asset coherence: tileset and character share palette and pixel density when prompted with same theme description ✓

---

1. Open game, blank prompt field
2. Type "ancient Japanese temple, cherry blossoms, spirit enemies"
3. Hit enter — Unity-style dev environment loads instantly. Grid lines, gizmo labels, grey capsule player. Fully playable.
4. Point out: "this is the engine — the theme is generating in the background"
5. While playing, type in director chat: "this feels too easy"
6. Director responds, negotiates — reply "yes harder"
7. Enemy count and speed update **instantly**, live, no reload. Point out: no images changed, just the schema
8. 25-30 seconds in — all assets ready. The POP hits: white flash, scanline sweep, world transforms in a single frame, screen shake lands it
9. Let that moment breathe. Don't talk over it.
10. Type in chat: "make it volcanic now"
11. Director warns it'll take ~30s, confirms — say yes
12. Keep playing through the dev environment re-appearing for the new theme, then the second POP
13. Show GameSchema in devtools — every field AI-filled and mutated through conversation

Keep demo to under 4 minutes. Three wow moments: the Unity dev environment loading instantly, the first POP, the instant physics change from chat. The POP is the hero — don't rush past it.
