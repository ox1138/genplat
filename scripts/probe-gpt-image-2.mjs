import { readFileSync } from "node:fs";

const m = readFileSync(".dev.vars", "utf-8").match(/OPENAI_API_KEY=(.+)/);
const key = m[1].trim();

async function probe(label, body) {
  const r = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  console.log(`\n--- ${label} (HTTP ${r.status}) ---`);
  console.log(text.slice(0, 800));
}

await probe("minimal", { model: "gpt-image-2", prompt: "a red square" });
await probe("with size 1024", { model: "gpt-image-2", prompt: "a red square", size: "1024x1024" });
await probe("with quality medium", { model: "gpt-image-2", prompt: "a red square", size: "1024x1024", quality: "medium" });
await probe("size 1536x1024", { model: "gpt-image-2", prompt: "a red square", size: "1536x1024", quality: "medium" });
