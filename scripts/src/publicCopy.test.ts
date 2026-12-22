import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

test("public copy describes previews without technology labels", () => {
  const app = new URL("../../artifacts/wedding-app/", import.meta.url);
  const pages = ["index.html"];
  for (const dir of ["src/", "public/"]) {
    for (const file of readdirSync(new URL(dir, app), { recursive: true, encoding: "utf8" })) {
      if (/\.(tsx?|html|webmanifest|json|vtt|txt|svg)$/i.test(file) && !file.includes(".test.")) {
        pages.push(dir + file);
      }
    }
  }
  for (const page of pages) {
    const source = readFileSync(new URL(page, app), "utf8");
    assert.doesNotMatch(source, /\b(?:ai|artificial[\s-]+intelligence)\b/i, page);
  }
});
