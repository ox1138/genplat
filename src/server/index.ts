import { Hono } from "hono";
import { DirectorAgent } from "./DirectorAgent";
import type { Env } from "./env";

export { DirectorAgent };

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => c.json({ ok: true }));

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
