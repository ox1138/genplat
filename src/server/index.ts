import { Hono } from "hono";
import { DirectorAgent } from "./DirectorAgent";
import type { Env } from "./env";

export { DirectorAgent };

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));

// Lists every R2 object stored for this session, grouped raw vs processed.
// Renders a static HTML page with inline previews — open it in a browser tab.
app.get("/debug/:sessionId", async (c) => {
  const sessionId = c.req.param("sessionId");
  const prefix = `sessions/${sessionId}/`;
  const list = await c.env.R2.list({ prefix, limit: 1000 });

  const groups: Record<string, Array<{ key: string; size: number }>> = {};
  for (const obj of list.objects) {
    const tail = obj.key.replace(prefix, "");
    const top = tail.split("/")[0];
    (groups[top] ??= []).push({ key: obj.key, size: obj.size });
  }

  const sorted = Object.keys(groups).sort();
  const groupHtml = sorted
    .map((g) => {
      const items = groups[g]
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((it) => {
          const url = `/r2/${it.key}`;
          const name = it.key.split("/").pop();
          return `<figure class="cell">
            <img src="${url}" loading="lazy" />
            <figcaption><a href="${url}" target="_blank">${name}</a><br/><span class="size">${(it.size / 1024).toFixed(1)} KB</span></figcaption>
          </figure>`;
        })
        .join("");
      return `<section><h2>${g} <small>(${groups[g].length})</small></h2><div class="grid">${items}</div></section>`;
    })
    .join("");

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>debug — ${sessionId}</title>
<style>
  body { font-family: ui-monospace, Menlo, monospace; background: #111; color: #ddd; margin: 0; padding: 24px; }
  h1 { font-size: 14px; color: #39e07a; letter-spacing: 2px; text-transform: uppercase; }
  h2 { font-size: 12px; color: #aaa; letter-spacing: 1px; text-transform: uppercase; border-bottom: 1px solid #2a2a2a; padding-bottom: 6px; margin-top: 32px; }
  small { color: #666; font-weight: normal; }
  .grid { display: flex; flex-wrap: wrap; gap: 12px; }
  .cell { background: #1a1a1a; border: 1px solid #2a2a2a; padding: 6px; margin: 0; max-width: 280px; }
  .cell img { display: block; max-width: 256px; max-height: 256px; image-rendering: pixelated; background: repeating-conic-gradient(#222 0 25%, #2a2a2a 0 50%) 0 0/16px 16px; }
  figcaption { font-size: 10px; color: #888; padding-top: 4px; word-break: break-all; }
  .size { color: #555; }
  a { color: #39e07a; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .empty { color: #666; font-style: italic; }
</style></head>
<body>
<h1>debug · session ${sessionId}</h1>
<p class="empty">${list.objects.length === 0 ? "no objects yet — wait for asset_ready events" : `${list.objects.length} objects · ${prefix}`}</p>
${groupHtml}
</body></html>`;
  return c.html(html);
});

// Serve any object the pipeline uploaded to R2. Keys look like
// `sessions/<id>/<kind>/v<n>/...`. Public for now — sessions are random UUIDs.
app.get("/r2/*", async (c) => {
  const key = c.req.path.replace(/^\/r2\//, "");
  if (!key) return c.text("missing key", 400);
  const obj = await c.env.R2.get(key);
  if (!obj) return c.text("not found", 404);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("cache-control", "public, max-age=300");
  return new Response(obj.body, { headers });
});

app.get("/ws/:sessionId", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") {
    return c.text("expected websocket upgrade", 426);
  }
  const sessionId = c.req.param("sessionId");
  const id = c.env.DIRECTOR.idFromName(sessionId);
  const stub = c.env.DIRECTOR.get(id);
  // Forward the upgrade request to the DO; DO returns the 101 response.
  const url = new URL(c.req.url);
  url.pathname = `/${sessionId}`;
  return stub.fetch(new Request(url.toString(), c.req.raw));
});

// Static assets are served by the [assets] binding automatically when the
// request doesn't match a route. In `wrangler dev`, the binding falls through
// to the assets directory; in Vite dev, the client is served by Vite on 5173
// and only /ws + /api hit the worker via the proxy.
app.notFound((c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
