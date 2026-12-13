import { DRESS_MEDIA_COVERAGE_LABELS, type DressMediaCoverage } from "./dressCoverage.js";
import { configuredImageModels, imageThinking } from "./imageModels.js";
import { logger } from "./logger.js";
import type { GeneratedLookImage } from "./lookGeneration.js";

export interface ReferenceImage {
  buffer: Buffer;
  mimeType: string;
  coverage?: DressMediaCoverage | null;
}

interface GeminiPart {
  thought?: boolean;
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

// Reference caps mirror the judge/generation limits: the bride is one subject
// (≤3 refs); the dress carries the garment detail (≤6 coverage views).
export const MAX_BRIDE_TRYON_REFERENCES = 3;
export const MAX_DRESS_TRYON_REFERENCES = 6;

/**
 * Assemble the Gemini `parts` payload: labeled bride references, labeled dress
 * references, then the prompt. Pure and capped, so it is unit-testable without
 * a live call.
 */
export function buildTryonImageParts(
  prompt: string,
  brideReferences: ReferenceImage[],
  dressReferences: ReferenceImage[],
): GeminiPart[] {
  const parts: GeminiPart[] = [{ text: "BRIDE REFERENCE IMAGES:" }];
  for (const ref of brideReferences.slice(0, MAX_BRIDE_TRYON_REFERENCES)) {
    parts.push({ inlineData: { mimeType: ref.mimeType, data: ref.buffer.toString("base64") } });
  }
  parts.push({ text: "DRESS REFERENCE IMAGES:" });
  for (const ref of dressReferences.slice(0, MAX_DRESS_TRYON_REFERENCES)) {
    if (ref.coverage) parts.push({ text: DRESS_MEDIA_COVERAGE_LABELS[ref.coverage] });
    parts.push({ inlineData: { mimeType: ref.mimeType, data: ref.buffer.toString("base64") } });
  }
  parts.push({ text: prompt });
  return parts;
}

const GEMINI_API_BASE =
  process.env.GEMINI_API_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta";

function imageSizeForModel(model: string): string | undefined {
  if (process.env.GEMINI_IMAGE_SIZE) return process.env.GEMINI_IMAGE_SIZE;
  return model.includes("2.5") ? undefined : "2K";
}

function isAvailabilityFailure(status: number, body: string): boolean {
  if (status === 404 || status === 429 || status >= 500) return true;
  if (status === 400) return /model|not found|not supported|unavailable|invalid model/i.test(body);
  return false;
}

interface GeminiImageResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  error?: { message?: string };
}

async function callImageModel(
  model: string,
  apiKey: string,
  parts: GeminiPart[],
): Promise<GeneratedLookImage> {
  const imageSize = imageSizeForModel(model);
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["IMAGE"],
      ...imageThinking(model),
      ...(imageSize ? { imageConfig: { imageSize, aspectRatio: "3:4" } } : {}),
    },
  };
  const url = `${GEMINI_API_BASE}/models/${model}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(model.startsWith("gemini-nano-banana-") ? 300_000 : 120_000),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Try-on image model ${model} request failed (${res.status}): ${text.slice(0, 300)}`);
    (err as Error & { availability?: boolean }).availability = isAvailabilityFailure(res.status, text);
    throw err;
  }
  const json = JSON.parse(text) as GeminiImageResponse;
  if (json.error) throw new Error(`Try-on image model ${model} error: ${json.error.message ?? "unknown"}`);
  const part = (json.candidates?.[0]?.content?.parts ?? []).find((p) => !p.thought && p.inlineData?.data);
  if (!part?.inlineData) {
    throw new Error(
      `Try-on image model ${model} returned no image (finishReason=${json.candidates?.[0]?.finishReason ?? "none"}).`,
    );
  }
  return {
    buffer: Buffer.from(part.inlineData.data, "base64"),
    mimeType: part.inlineData.mimeType || "image/jpeg",
    model,
  };
}

/**
 * Build the engine's `generate(prompt)` function bound to this look's bride and
 * dress references. Give the primary model a correction pass before trying
 * another configured renderer on quality failures. Within a single attempt,
 * only availability errors may fall through to another model.
 */
export function createTryonGenerator(params: {
  brideReferences: ReferenceImage[];
  dressReferences: ReferenceImage[];
  apiKey?: string;
}): (prompt: string, attempt: number) => Promise<GeneratedLookImage> {
  const apiKey = params.apiKey ?? process.env.GOOGLE_AI_API_KEY ?? process.env.GEMINI_API_KEY;
  const models = configuredImageModels();

  return async (prompt: string, attempt: number): Promise<GeneratedLookImage> => {
    if (!apiKey) throw new Error("Gemini API key is required for try-on generation.");
    const parts = buildTryonImageParts(prompt, params.brideReferences, params.dressReferences);
    let lastError: Error | null = null;
    // Attempts 1 and 2 use the primary. Each subsequent quality retry
    // prefers the next configured model. Never increase the attempt budget.
    const start = models.length > 1 ? Math.max(0, attempt - 2) % models.length : 0;
    for (const model of [...models.slice(start), ...models.slice(0, start)]) {
      try {
        return await callImageModel(model, apiKey, parts);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        const availability = (lastError as Error & { availability?: boolean }).availability;
        if (!availability) throw lastError;
        logger.warn({ model, attempt, err: lastError.message }, "Try-on image model unavailable; trying fallback");
      }
    }
    throw lastError ?? new Error("All try-on image models failed.");
  };
}
