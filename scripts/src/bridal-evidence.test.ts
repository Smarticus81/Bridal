import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { validateBridalEvidence } from "./bridal-evidence.js";
test("release review rejects synthetic fixtures, missing trials, low scores, changed photos and stale approval", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "review-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "report.json"),
    sign = path.join(root, "manual-acceptance.json");
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const scores = {
    pass: true,
    faceVisible: true,
    exactlyOnePerson: true,
    extraPeople: false,
    textArtifacts: false,
    brideLikenessScore: 0.82,
    bodyProportionScore: 0.85,
    garmentFidelityScore: 0.88,
    compositionScore: 0.74,
  };
  const cases = [1, 2].map((n) => {
    fs.writeFileSync(path.join(root, `look-${n}.jpg`), "fixture" + n);
    return {
      case: n,
      passed: true,
      attempts: [{ scores, model: "stub" }],
      elapsedMs: 40,
      outputSha256: hash("fixture" + n),
      subjectSha256: hash("s" + n),
      gownSha256: hash("g" + n),
    };
  });
  const report = { planned: 2, cases, version: 1, synthetic: false, consentConfirmed: true };
  function save(overrides = {}) {
    fs.writeFileSync(file, JSON.stringify({ ...report, ...overrides }));
  }
  const check = () => validateBridalEvidence(file, sign);
  save();
  fs.writeFileSync(
    sign,
    JSON.stringify({
      reviewedBy: "fixture",
      accepted: true,
      reviewedAt: new Date().toISOString(),
      reportSha256: hash(JSON.stringify(report)),
      identity: true,
      proportions: true,
      fabric: true,
      cut: true,
      embellishments: true,
      diverseBodyTypes: true,
      diverseSkinTones: true,
    }),
  );
  assert.equal(check(), 2);
  save({ synthetic: true });
  assert.throws(check, /Consented/);
  save({ planned: 3 });
  assert.throws(check, /incomplete/);
  save({ note: "altered" });
  assert.throws(check, /sign-off/);
  scores.garmentFidelityScore = 0.87;
  save();
  assert.throws(check, /Quality/);
  scores.garmentFidelityScore = 0.88;
  save();
  fs.writeFileSync(path.join(root, "look-2.jpg"), "changed");
  assert.throws(check, /Changed/);
});
