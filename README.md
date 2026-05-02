# themegen-platformer

Type a theme, get a playable 2D platformer in ~20 seconds. An LLM writes a game schema, gpt-image-2 generates pixel art for tiles / player / enemies / background, Phaser runs the game in the browser, and a "director" chat lets you adjust the world live ("make it harder", "give me water hazards instead of spikes").

## Architecture

```
 Browser (Vite :5173)            Worker (wrangler :8787)
 ┌────────────────────┐          ┌─────────────────────────────────┐
 │ React + Phaser     │  WS      │ Hono router                     │
 │  ChatPanel ────────┼─────────►│  /ws/:sessionId  ─► DirectorAgent│
 │  PlayScene  ◄──────┼──events──│                    (Durable Obj)│
 │  HUD               │          │                     ├─ SQLite   │
 │                    │  HTTP    │                     └─ schema/  │
 │  Asset <img> ──────┼─/r2/*───►│  /r2/* ─► R2 bucket  conv/cache │
 └────────────────────┘          │                                 │
                                 │  Workers AI (llama-3.1-70b)     │
                                 │  OpenAI gpt-image-2 (REST)      │
                                 │  @cf-wasm/photon (slice/resize) │
                                 └─────────────────────────────────┘
```

- **`DirectorAgent`** is a Durable Object per session. Holds the schema, conversation, and asset cache. SQLite is the index; R2 is the source of truth for image bytes — if SQLite is empty (legacy session, state wipe), the DO lists R2 to rebuild the cache.
- **Image pipeline** (`src/server/images/`): build prompt → POST to gpt-image-2 → Photon slices the sheet into per-cell PNGs → uploads each to R2 → emits `asset_ready` over WS with URLs and per-tile collider rects (ground surface line, hazard bbox).
- **Client** loads textures from `/r2/*` and hot-swaps them onto live Phaser sprites without reloading the level.

## Prerequisites

- Node 18+
- `wrangler` (installed as a dev dep — no global install needed)
- A Cloudflare account (for Workers AI). Local `wrangler dev` runs the worker, DO, and R2 emulated locally; only the AI binding talks to Cloudflare's remote service.
- An OpenAI API key with access to `gpt-image-2` (image generation is gated; `gpt-image-1` will not work as a drop-in — quality params differ).

## Setup

```bash
npm install
npx wrangler secret put OPENAI_API_KEY     # paste your key
```

R2 bucket is named `themegen-assets` in `wrangler.jsonc`. For local dev, miniflare auto-creates an emulated bucket under `.wrangler/state/v3/r2/themegen-assets/`. For deploy, create the real bucket once: `npx wrangler r2 bucket create themegen-assets`.

## Running (two terminals)

```bash
# terminal 1 — worker on :8787 (DO + R2 + /ws + /r2 + /debug + /api)
npm run wrangler:dev

# terminal 2 — Vite dev server on :5173 (React + Phaser, HMR)
npm run dev
```

Open <http://localhost:5173>. Vite proxies `/ws`, `/r2`, `/api`, `/debug` → `localhost:8787` (see `vite.config.ts`).

> **Restart wrangler when you change worker code.** Vite HMR handles client changes; wrangler does not reliably hot-reload Durable Object classes.

## Useful URLs

- `http://localhost:5173/?session=<uuid>` — replay a specific session. Loads its persisted schema and re-emits cached `asset_ready` events without regenerating. UUID format strict (8-4-4-4-12 hex).
- `http://localhost:8787/debug/<sessionId>` — server-rendered grid of every R2 object for that session (raw OpenAI bytes + per-tile slices). Click any image to open it standalone.
- `http://localhost:8787/r2/<key>` — direct fetch of any R2 object. Same path returned in `asset_ready.urls`.

## Build / deploy

```bash
npm run build              # tsc + Vite build → dist/
npm run wrangler:deploy    # publish worker + assets binding
```

## Project layout

```
src/
  client/              React + Phaser
    App.tsx            WS handler, asset queue/drain
    game/
      PhaserGame.tsx   Phaser bootstrap
      scenes/PlayScene.ts
      hotSwap.ts       texture loading & swap
      placeholders.ts  procedural fallback art
  server/              Cloudflare Worker
    index.ts           Hono routes (/ws, /r2, /debug, /api)
    DirectorAgent.ts   Durable Object: schema, conversation, asset cache
    llm/               schema generation + director chat (Workers AI)
    images/            pipeline.ts → openai.ts → photon.ts (slice/analyze)
    validation/        zod schema + cross-field rules + clamp
  shared/              types reused on both sides
    gameSchema.ts
    wireEvents.ts
```

## Troubleshooting

- **WS "closed before connection established"** — React StrictMode double-mounts in dev. The first socket is torn down and the second succeeds; harmless. Server log will show `101 Switching Protocols`.
- **`asset_ready` events appear but textures don't swap** — usually a Phaser scene-shutdown race. The `loadAssetTextures` loader listens for `Phaser.Scenes.Events.SHUTDOWN` and re-queues pending assets so the next mount drains them.
- **`(asset gen failed for: player ...)`** — gpt-image-2 rejected the prompt. Most common cause is a copyrighted character name in `assets.spritePrompt`. Edit the schema or change the theme.
- **Sprites look squashed** — confirm the prompt grid + cell dimensions match the resize target in `OUTPUT_DIMS` (`pipeline.ts`). Mismatched aspects produce non-uniform stretches.
