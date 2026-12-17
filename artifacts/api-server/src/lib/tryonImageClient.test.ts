import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_BRIDE_TRYON_REFERENCES,
  MAX_DRESS_TRYON_REFERENCES,
  buildTryonImageParts,
  createTryonGenerator,
  type ReferenceImage,
} from "./tryonImageClient.js";

const ref = (label: string): ReferenceImage => ({ buffer: Buffer.from(label), mimeType: "image/jpeg" });

test("payload labels bride refs, then dress refs, then the prompt", () => {
  const parts = buildTryonImageParts("PROMPT", [ref("b1")], [ref("d1")]);
  assert.equal(parts[0]!.text, "BRIDE REFERENCE IMAGES:");
  assert.equal(parts[1]!.inlineData?.data, Buffer.from("b1").toString("base64"));
  assert.equal(parts[2]!.text, "DRESS REFERENCE IMAGES:");
  assert.equal(parts[3]!.inlineData?.data, Buffer.from("d1").toString("base64"));
  assert.equal(parts[parts.length - 1]!.text, "PROMPT");
});

test("bride and dress references are capped", () => {
  const brides = Array.from({ length: 8 }, (_, i) => ref(`b${i}`));
  const dresses = Array.from({ length: 12 }, (_, i) => ref(`d${i}`));
  const parts = buildTryonImageParts("P", brides, dresses);
  const images = parts.filter((p) => p.inlineData);
  assert.equal(images.length, MAX_BRIDE_TRYON_REFERENCES + MAX_DRESS_TRYON_REFERENCES);
});

test("inline data is base64 with the ref's mime type", () => {
  const parts = buildTryonImageParts("P", [{ buffer: Buffer.from([1, 2, 3]), mimeType: "image/png" }], []);
  const img = parts.find((p) => p.inlineData);
  assert.equal(img?.inlineData?.mimeType, "image/png");
  assert.equal(img?.inlineData?.data, Buffer.from([1, 2, 3]).toString("base64"));
});

test("try-ons use high-thinking Nano Banana 3 and preserve 2K references on availability fallback", async (t) => {
  const env = process.env;
  process.env = { ...env };
  t.after(() => {
    process.env = env;
  });
  for (const key of [
    "GEMINI_IMAGE_MODELS",
    "GEMINI_IMAGE_MODEL",
    "GEMINI_IMAGE_FALLBACK_MODELS",
    "NANO_BANANA_MODEL",
    "GEMINI_IMAGE_SIZE",
  ]) {
    delete process.env[key];
  }

  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push(url.split("/models/")[1]!.split(":")[0]!);
    const body = JSON.parse(String(options.body));
    assert.deepEqual(body.generationConfig.imageConfig, { imageSize: "2K", aspectRatio: "3:4" });
    assert.deepEqual(body.contents[0].parts, buildTryonImageParts("try", [ref("bride")], [ref("dress")]));
    if (calls.length === 1) {
      assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "HIGH");
      return new Response("Busy", { status: 503 });
    }
    assert.equal(body.generationConfig.thinkingConfig, undefined);
    const inlineData = { mimeType: "image/jpeg", data: Buffer.from("result").toString("base64") };
    return Response.json({ candidates: [{ content: { parts: [{ inlineData }] } }] });
  });
  const generate = createTryonGenerator({
    apiKey: "fixture",
    brideReferences: [ref("bride")],
    dressReferences: [ref("dress")],
  });
  const result = await generate("try", 1);
  assert.deepEqual(calls, ["gemini-nano-banana-3", "gemini-3-pro-image"]);
  assert.equal(result.model, "gemini-3-pro-image");
  assert.equal(result.buffer.toString(), "result");
});

test("quality retries immediately rotate through configured models", async (t) => {
  const env = process.env;
  process.env = { ...env, GEMINI_IMAGE_MODELS: "first,second,third" };
  t.after(() => {
    process.env = env;
  });
  t.mock.method(globalThis, "fetch", async () => {
    const inlineData = { data: Buffer.from("result").toString("base64"), mimeType: "image/jpeg" };
    return Response.json({ candidates: [{ content: { parts: [{ inlineData }] } }] });
  });
  const generate = createTryonGenerator({
    apiKey: "fixture",
    brideReferences: [ref("b")],
    dressReferences: [ref("d")],
  });
  const order: string[] = [];
  for (let attempt = 1; attempt <= 4; attempt++) order.push((await generate("try", attempt)).model);
  assert.deepEqual(order, ["first", "second", "third", "first"]);
});

test("a withdrawn photo is never forwarded to a fallback renderer", async (t) => {
  const env = process.env;
  process.env = { ...env, GEMINI_IMAGE_MODELS: "first,second" };
  t.after(() => {
    process.env = env;
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response("Busy", { status: 503 });
  });
  const generate = createTryonGenerator({
    apiKey: "test",
    brideReferences: [ref("subject")],
    dressReferences: [ref("gown")],
    beforeRequest: async () => {
      if (calls) throw new Error("withdrawn");
    },
  });
  await assert.rejects(generate("try", 1), /withdrawn/);
  assert.equal(calls, 1);
});
