import "../loadEnv.js";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { TryonQualityError } from "../lib/tryonQuality.js";
import { runTryonLook } from "../lib/runTryonLook.js";
import { assertReferenceImageQuality } from "../lib/referenceImageQuality.js";
import { reviewBridePhoto } from "../lib/bridePhotoReview.js";

async function main() {
  if (!(process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY)) {
    throw new Error("The live synthetic fitting check requires a configured Gemini key.");
  }
  if (process.env.TRYON_QUALITY_GATE?.toLowerCase() === "off") {
    throw new Error("The synthetic fitting check requires the garment quality judge.");
  }
  const source = path.resolve("samples/tryon");
  const [subject, front] = await Promise.all(["subject.jpg", "gown-front.jpg"].map(file => readFile(path.join(source, file))));
  if (!subject || !front) throw new Error("Missing synthetic fixture");
  const quality = await assertReferenceImageQuality({ buffer: subject, minEdgePx: 256, profile: "couple", label: "Synthetic subject" });
  const review = await reviewBridePhoto(subject, quality);
  if (!review.ok) throw new Error(review.reason);
  const start = Date.now();
  // Only this CLI can retain a rejected image, using the bundled synthetic
  // pair. Customer requests keep rejected renders in memory only.
  const attempts = process.argv.includes("--single") ? 1 : 4;
  const result = await runTryonLook({
    sessionId: 0, attempts,
    dress: { styleName: "Satin study", neckline: "square", fabric: "satin with asymmetric floral lace", silhouette: "A-line", color: "ivory" },
    brideReferences: [{ buffer: subject, mimeType: "image/jpeg" }],
    dressReferences: [{ buffer: front, mimeType: "image/jpeg", coverage: "front" }],
  }).catch((error: unknown) => {
    if (!(error instanceof TryonQualityError) || !error.generated.buffer.length) throw error;
    return { model: error.generatedModel, polished: error.generated.buffer,
      report: error.report, attempts, consultantReview: true };
  });
  const dir = path.join("qa-output", "tryon", new Date().toISOString().replaceAll(":", "-"));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const hash = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");
  const filename = result.consultantReview ? "rejected.jpg" : "look.jpg";
  await writeFile(path.join(dir, filename), result.polished, { mode: 0o600 });
  await writeFile(path.join(dir, "report.json"), JSON.stringify({
    synthetic: true, published: false, filename, model: result.model, attempts: result.attempts,
    elapsedMs: Date.now() - start, meetsTarget: !result.consultantReview, scores: result.report,
    subjectSha256: hash(subject), gownSha256: hash(front), outputSha256: hash(result.polished),
  }, null, 2), { mode: 0o600 });
  console.log(`Saved synthetic fitting and report in ${dir}`);
  if (result.consultantReview) throw new Error("Generated look fell below the publication target.");
}
main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "Synthetic fitting check failed.");
  process.exitCode = 1;
});
