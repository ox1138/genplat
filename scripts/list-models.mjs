// Lists every model on the OpenAI account so we can see if gpt-image-2 actually
// exists. Reads the key from .dev.vars without touching shell-escaping foot-guns.
import { readFileSync } from "node:fs";

const m = readFileSync(".dev.vars", "utf-8").match(/OPENAI_API_KEY=(.+)/);
if (!m) { console.error("no OPENAI_API_KEY in .dev.vars"); process.exit(1); }
const key = m[1].trim();

const res = await fetch("https://api.openai.com/v1/models", {
  headers: { Authorization: `Bearer ${key}` },
});
if (!res.ok) {
  console.error("HTTP", res.status, await res.text());
  process.exit(1);
}
const json = await res.json();
const imageModels = json.data
  .filter((m) => m.id.includes("image") || m.id.includes("dall"))
  .map((m) => m.id)
  .sort();
console.log("image-related models on account:");
for (const id of imageModels) console.log(" ", id);
