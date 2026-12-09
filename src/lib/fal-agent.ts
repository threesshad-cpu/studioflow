import { createFalClient } from "@fal-ai/client";

if (!process.env.FAL_KEY) {
  throw new Error("FAL_KEY is missing. Add it to .env.local.");
}

export const falAgent = createFalClient({
  credentials: process.env.FAL_KEY,
}).agent;
