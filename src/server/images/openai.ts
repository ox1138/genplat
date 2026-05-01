import type { Env } from "../env";

const ENDPOINT = "https://api.openai.com/v1/images/generations";
// PRD specifies gpt-image-2. If your account doesn't have access, OpenAI will
// return 400 with "model not found" and the pipeline's per-asset try/catch
// will surface that in the chat as "asset gen failed for: …".
const MODEL = "gpt-image-2";

export class OpenAIError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function generateImage(
  prompt: string,
  size: "1024x1024" | "1024x1536" | "1536x1024",
  env: Env,
): Promise<Uint8Array> {
  if (!env.OPENAI_API_KEY) {
    throw new OpenAIError(0, "OPENAI_API_KEY not set");
  }
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      prompt,
      size,
      n: 1,
      // gpt-image-2 returns 500 if `quality` is set to gpt-image-1's values
      // ("low"/"medium"/"high"). Omit and let the model use its default —
      // returns 200 with usable b64_json. Add back when OpenAI publishes the
      // gpt-image-2 quality values.
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new OpenAIError(res.status, `OpenAI ${res.status}: ${body.slice(0, 300)}`);
  }
  const json = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
  const item = json.data?.[0];
  if (!item) throw new OpenAIError(500, "OpenAI response had no data[0]");

  if (item.b64_json) {
    return Uint8Array.from(atob(item.b64_json), (c) => c.charCodeAt(0));
  }
  if (item.url) {
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) throw new OpenAIError(imgRes.status, "fetch image url failed");
    return new Uint8Array(await imgRes.arrayBuffer());
  }
  throw new OpenAIError(500, "OpenAI response had no b64_json or url");
}
