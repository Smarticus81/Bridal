import "../loadEnv.js";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { runTryonLook } from "../lib/runTryonLook.js";
import { reviewBridePhoto } from "../lib/bridePhotoReview.js";
import { assertReferenceImageQuality } from "../lib/referenceImageQuality.js";
import { TryonQualityError, tryonThresholdFailures } from "../lib/tryonQuality.js";

const manifest = z.object({
  consentForReviewAndProcessing: z.literal(true),
  adultsOnly: z.literal(true),
  gownRightsConfirmed: z.literal(true),
  cases: z
    .array(
      z.object({
        subject: z.string().min(1),
        front: z.string().min(1),
        styleName: z.string().min(1),
        silhouette: z.string(),
        fabric: z.string(),
        neckline: z.string(),
        color: z.string(),
      }),
    )
    .min(1),
});
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
async function main() {
  const file = process.argv[2];
  if (!file || file === "--") throw Error("Pass a consented fixture manifest path");
  const input = manifest.parse(JSON.parse(await readFile(file, "utf8")));
  if (
    !(process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY) ||
    process.env.TRYON_QUALITY_GATE?.toLowerCase() === "off"
  )
    throw Error("Gemini and quality review are required");
  const dir = path.resolve("qa-output", "bridal", new Date().toISOString().replaceAll(":", "-"));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const cases: Record<string, unknown>[] = [];
  let failed = false;
  for (const [i, fixture] of input.cases.entries()) {
    const start = Date.now();
    const attempts: Record<string, unknown>[] = [];
    const row: Record<string, unknown> = { case: i + 1, attempts, passed: false };
    cases.push(row);
    try {
      const { subject, front, ...dress } = fixture;
      const portrait = await readFile(path.resolve(path.dirname(file), subject));
      const gown = await readFile(path.resolve(path.dirname(file), front));
      row.subjectSha256 = hash(portrait);
      row.gownSha256 = hash(gown);
      const check = await assertReferenceImageQuality({
        buffer: portrait,
        minEdgePx: 256,
        profile: "couple",
        label: "Review subject",
      });
      if (!(await reviewBridePhoto(portrait, check)).ok) throw Error("photo");
      const result = await runTryonLook({
        sessionId: 0,
        dress,
        brideReferences: [{ buffer: portrait, mimeType: "image/jpeg" }],
        dressReferences: [{ buffer: gown, mimeType: "image/jpeg", coverage: "front" }],
        onReview: (model, report) => {
          const { reasons, ...scores } = report;
          attempts.push({ model, scores, elapsedMs: Date.now() - start });
        },
      });
      if (result.consultantReview || !result.report.pass || tryonThresholdFailures(result.report).length)
        throw Error("review");
      row.outputSha256 = hash(result.polished);
      await writeFile(path.join(dir, `look-${i + 1}.jpg`), result.polished, { mode: 0o600 });
      row.passed = true;
    } catch (e) {
      row.failure =
        e instanceof TryonQualityError || (e instanceof Error && e.message === "review")
          ? "quality"
          : e instanceof Error && e.message === "photo"
            ? "photo"
            : "input_or_provider";
      failed = true;
    }
    row.elapsedMs = Date.now() - start;
    await writeFile(
      path.join(dir, "report.json"),
      JSON.stringify(
        { version: 1, synthetic: false, consentConfirmed: true, planned: input.cases.length, cases },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    console.log("Case", i + 1, row.passed ? "accepted" : row.failure, row.elapsedMs, "ms");
  }
  console.log("Private review folder", dir);
  if (failed) process.exitCode = 1;
}
main().catch(() => {
  console.error(
    "Review could not start or finish. Check the manifest, permissions and provider configuration.",
  );
  process.exitCode = 1;
});
