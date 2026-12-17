export const PRIMARY_IMAGE_MODEL = "gemini-nano-banana-3";
const FALLBACK_IMAGE_MODELS = ["gemini-3-pro-image", "gemini-nano-banana-2.1"];

export function configuredImageModels(env: Record<string, string | undefined> = process.env): string[] {
  const primary = env.GEMINI_IMAGE_MODEL ?? env.NANO_BANANA_MODEL ?? PRIMARY_IMAGE_MODEL;
  const fallback = env.GEMINI_IMAGE_FALLBACK_MODELS ?? FALLBACK_IMAGE_MODELS.join(",");
  const chain = env.GEMINI_IMAGE_MODELS || [primary, fallback].join(",");
  return [
    ...new Set(
      chain
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];
}

export function supportsReferences(model: string): boolean {
  return (
    model === PRIMARY_IMAGE_MODEL ||
    model === "gemini-nano-banana-2.1" ||
    /^gemini-3(?:\.\d+)?-(?:pro|flash)-image$/i.test(model)
  );
}

// Keep explicitly pinned Pro installations usable during rollout.
export function supportsPrimary(model: string | undefined): boolean {
  return model === PRIMARY_IMAGE_MODEL || model === "gemini-3-pro-image";
}

export function imageThinking(model: string) {
  return model === PRIMARY_IMAGE_MODEL || model === "gemini-nano-banana-2.1"
    ? { thinkingConfig: { thinkingLevel: "HIGH" } }
    : {};
}
