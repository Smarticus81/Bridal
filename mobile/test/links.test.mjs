import test from "node:test";
import assert from "node:assert/strict";
import { destination, invitation, origin, shopUrl } from "../src/links.ts";

const token = "bride-Ap4etUi43-WWQ0q_aZ";
const fitting = origin + "/try/" + token;

test("only Glimpse lookbooks and storefronts are accepted as invitations", () => {
  assert.equal(invitation("  " + fitting + "/?via=qr#private  "), fitting);
  assert.equal(invitation("https://glimpsebridal.com/boutique/willow-2"), origin + "/boutique/willow-2");
  for (const path of [
    "/login#verify=secret",
    "/catalog",
    "/try/x",
    "/try/" + token + "/edit",
    "/api/shop/register",
    "/look/" + token,
    "/vote#key",
    "/try/%2F" + token,
  ]) {
    assert.equal(invitation(origin + path), null);
  }
});

test("the scanner rejects other origins, non-HTTPS URLs, credentials and malformed codes", () => {
  for (const host of [
    "https://www.glimpsebridal.com.fake.test",
    "https://user@www.glimpsebridal.com",
    origin + ":3000",
    "http://www.glimpsebridal.com",
    "https://fake.test",
    "file:///tmp",
    "javascript:open",
  ]) {
    assert.equal(invitation(host + "/try/" + token), null);
  }
  for (const raw of [
    "",
    "my link",
    "data:text/html,hey",
    origin + "/try/" + token + "\\a",
    fitting + "?".repeat(5000),
  ]) {
    assert.equal(invitation(raw), null);
  }
});

test("shop navigation is same origin and external actions require separate handling", () => {
  assert.deepEqual(destination(shopUrl), { kind: "internal", url: shopUrl });
  assert.equal(destination(fitting).kind, "internal");
  for (const url of ["mailto:?subject=Fitting", "sms:?body=Welcome", "tel:123", "https://wa.me/?text=Hi"]) {
    assert.equal(destination(url).kind, "external");
  }
  for (const url of [
    "file:///etc",
    "javascript:void(0)",
    "data:text/html,",
    "http://example.com",
    "blob:" + fitting,
  ]) {
    assert.equal(destination(url).kind, "block");
  }
});

import { invitationQr } from "../src/qr.ts";

test("QR codes carry only a canonical invitation, never a private result or extra parameters", () => {
  const image = invitationQr(fitting);
  assert.match(image, /^data:image\/gif;base64,/);
  assert.equal(invitationQr(fitting + "?email=private#secret"), image);
  assert.equal(invitationQr(origin + "/look/" + token), null);
  assert.equal(invitationQr(shopUrl), null);
});
