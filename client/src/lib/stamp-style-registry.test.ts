import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveStampStyle, resolveWalletHeroStyle, stampRows } from "./stamp-style-registry.ts";

test("B-taco resolves from the walletHeroStyle value", () => {
  assert.equal(resolveStampStyle("B-taco"), "B-taco");
  assert.equal(resolveWalletHeroStyle("B-taco"), "B-taco");
});

test("B-taco-photo uses the same site theme as B-taco; only the Wallet hero key differs", () => {
  assert.equal(resolveStampStyle("B-taco-photo"), "B-taco");
  assert.equal(resolveWalletHeroStyle("B-taco-photo"), "B-taco-photo");
});

test("null, missing, unknown and non-string values fall back to the current look", () => {
  for (const value of [null, undefined, "", "b-taco", "B-taco-PHOTO", "Z-nope", "serendiville", 5, {}]) {
    assert.equal(resolveStampStyle(value), null);
    assert.equal(resolveWalletHeroStyle(value), null);
  }
});

test("5 stamps are laid out 3+2", () => {
  assert.deepEqual(stampRows(5), [3, 2]);
});

test("other card sizes stay balanced and add up", () => {
  assert.deepEqual(stampRows(3), [3]);
  assert.deepEqual(stampRows(4), [2, 2]);
  assert.deepEqual(stampRows(8), [4, 4]);
  assert.deepEqual(stampRows(10), [5, 5]);
  for (let n = 3; n <= 20; n += 1) {
    const rows = stampRows(n);
    assert.equal(rows.reduce((a, b) => a + b, 0), n);
    assert.ok(Math.max(...rows) <= 5);
  }
});
