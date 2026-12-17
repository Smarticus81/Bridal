import { z } from "zod";

// Have the reviewer report observable differences, not probabilities. Each
// axis is measured independently so a bad background cannot change likeness.
const axes = {
  brideLikenessScore: {
    faceShape: "face shape and jawline",
    eyes: "eye shape, spacing and brows",
    features: "nose, lips and smile",
    complexion: "skin tone, texture and apparent age",
    hair: "hairline, hair texture and style",
  },
  garmentFidelityScore: {
    neckline: "neckline cut, depth and bodice construction",
    sleeves: "sleeves or straps, width and placement",
    skirt: "skirt silhouette, hem and train",
    decoration: "lace and embellishment design, scale, placement and side",
    fabric: "fabric color, surface and sheen",
  },
  bodyProportionScore: {
    shoulders: "shoulder span relative to head width",
    torso: "torso length and natural waist height",
    build: "original build without slimming or reshaping",
    arms: "arm lengths, widths and position",
    stance: "height ratios and posture",
  },
  compositionScore: {
    framing: "complete full-length framing from head to hem",
    hands: "natural hands, fingers and limb anatomy",
    edges: "clean cutout edges and natural background without stretched bands",
    lighting: "consistent light direction and contact shadows",
    perspective: "realistic perspective, scale and floor contact",
  },
} as const;

const integrity = z.object({
  exactlyOnePerson: z.boolean(),
  faceVisible: z.boolean(),
  extraPeople: z.boolean(),
  textArtifacts: z.boolean(),
  pass: z.boolean(),
});
const grades = ["match", "minor", "mismatch", "unclear"] as const;
const descriptions = Object.assign({}, ...Object.values(axes)) as Record<string, string>;
const properties = {
  ...Object.fromEntries(Object.entries(descriptions).map(([name, description]) =>
    [name, { type: "STRING", enum: grades, description }])),
  ...Object.fromEntries(Object.keys(integrity.shape).map(key => [key, { type: "BOOLEAN" }])),
};

export const reviewSchema = {
  type: "OBJECT", properties, required: Object.keys(properties),
};

export const reviewInstructions = [
  "Inspect each named feature independently. Judge the GENERATED IMAGE against the separate person and garment references. For composition, judge photographic realism in the output itself.",
  "match = faithfully preserved or clearly correct. minor = a small visible rendering variation that does not change the design or anatomy. mismatch = a missing, changed or invented feature or a visible defect. unclear = insufficient visible evidence to judge.",
  "Compare like areas. Judge the person from the bride photos and the garment from the dress photos. Ignore the mannequin and catalog model anatomy. Distinguish fabric drape, folds and lighting from changes to body shape or garment construction.",
  "Use mismatch for any slimming, lengthening, altered facial structure, different dress design, missing or mirrored decoration, or stretched background bands. If a feature is absent in both photos, that feature matches. Evaluate only the visible view of the dress.",
  "Report exactlyOnePerson, faceVisible, extraPeople and textArtifacts for the generated image alone. Set pass=false if you find any material defect, uncertainty, wrong subject or dress, obscured face, extra person, text, watermark, or unrealistic compositing.",
].join("\n");

// Only a cosmetic variation receives partial credit. Even one material
// difference or inconclusive comparison vetoes publication, regardless of mean.
export function parseLiveTryonReport(text: string) {
  const input = z.record(z.string(), z.unknown()).parse(JSON.parse(text));
  const flags = integrity.parse(input);
  if (Object.keys(input).some(key => !Object.hasOwn(properties, key))) throw new Error("Unexpected review field");
  const reasons: string[] = [];
  let veto = false;
  const grade = z.enum(grades);
  function score(features: Record<string, string>) {
    let points = 0;
    for (const key of Object.keys(features)) {
      const finding = grade.parse(input[key]);
      if (finding === "match") points += 2;
      else {
        reasons.push(key + "/" + finding);
        if (finding === "minor") points += 1;
        else veto = true;
      }
    }
    return points / (2 * Object.keys(features).length);
  }
  const brideLikenessScore = score(axes.brideLikenessScore);
  const garmentFidelityScore = score(axes.garmentFidelityScore);
  const bodyProportionScore = score(axes.bodyProportionScore);
  const compositionScore = score(axes.compositionScore);
  return {
    ...flags, brideLikenessScore, garmentFidelityScore, bodyProportionScore, compositionScore,
    pass: flags.pass && !veto, reasons, rubric: "features-v1" as const,
  };
}

// Only our own descriptions may enter a follow-up prompt.
export function correctionTargets(reasons: string[]): string[] {
  return reasons.flatMap(reason => {
    const key = reason.split("/")[0]!;
    return Object.hasOwn(descriptions, key) ? [descriptions[key]!] : [];
  });
}
