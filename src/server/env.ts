import type { DirectorAgent } from "./DirectorAgent";

export interface Env {
  AI: Ai;
  R2: R2Bucket;
  DIRECTOR: DurableObjectNamespace<DirectorAgent>;
  ASSETS: Fetcher;
  OPENAI_API_KEY?: string;
}
