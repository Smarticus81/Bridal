import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const digest = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export function validateBridalEvidence(reportFile: string, reviewFile: string) {
  const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
  if (report.version !== 1 || report.consentConfirmed !== true || report.synthetic !== false)
    throw Error("Consented bridal references are required");
  if (!Array.isArray(report.cases) || !report.cases.length || report.cases.length !== report.planned)
    throw Error("Review is incomplete");
  const uniquePeople = new Set<string>(),
    uniqueGowns = new Set<string>();
  for (const [index, row] of report.cases.entries()) {
    const id = index + 1;
    if (
      row.case !== id ||
      row.passed !== true ||
      !(row.elapsedMs > 0) ||
      !Array.isArray(row.attempts) ||
      !row.attempts.length ||
      ![row.subjectSha256, row.gownSha256, row.outputSha256].every(
        (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s),
      )
    )
      throw Error("Incomplete fitting " + id);
    uniquePeople.add(row.subjectSha256);
    uniqueGowns.add(row.gownSha256);
    const { scores: s, model } = row.attempts.at(-1);
    const good = (n: number, min: number) => Number.isFinite(n) && n >= min && n <= 1;
    if (
      !model ||
      s.pass !== true ||
      s.exactlyOnePerson !== true ||
      s.faceVisible !== true ||
      s.textArtifacts !== false ||
      s.extraPeople !== false ||
      !good(s.garmentFidelityScore, 0.88) ||
      !good(s.brideLikenessScore, 0.82) ||
      !good(s.bodyProportionScore, 0.85) ||
      !good(s.compositionScore, 0.74)
    )
      throw Error("Quality review failed for fitting " + id);
    if (digest(path.join(path.dirname(reportFile), `look-${id}.jpg`)) !== row.outputSha256)
      throw Error("Changed output for fitting " + id);
  }
  if (uniquePeople.size < 2 || uniqueGowns.size < 2) throw Error("Review needs multiple subjects and gowns");
  const review = JSON.parse(fs.readFileSync(reviewFile, "utf8"));
  const criteria = [
    "identity",
    "proportions",
    "fabric",
    "cut",
    "embellishments",
    "diverseBodyTypes",
    "diverseSkinTones",
  ];
  if (
    !review.reviewedBy?.trim() ||
    !Number.isFinite(Date.parse(review.reviewedAt)) ||
    Date.parse(review.reviewedAt) > Date.now() ||
    review.reportSha256 !== digest(reportFile) ||
    review.accepted !== true ||
    !criteria.every((k) => review[k] === true)
  )
    throw Error("Stylist sign-off is incomplete or refers to another report");
  return report.cases.length;
}
