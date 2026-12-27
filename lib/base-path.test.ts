import assert from "node:assert/strict";
import test from "node:test";
import { normalizeBasePath, withBasePath } from "./base-path";

test("an empty base path stays at the site root", () => {
  assert.equal(normalizeBasePath(undefined), "");
  assert.equal(normalizeBasePath(""), "");
  assert.equal(normalizeBasePath("   "), "");
  assert.equal(normalizeBasePath("/"), "");
});

test("the portal prefix is normalized", () => {
  assert.equal(normalizeBasePath("/apps/airport-board"), "/apps/airport-board");
  assert.equal(normalizeBasePath("/apps/airport-board/"), "/apps/airport-board");
  assert.equal(normalizeBasePath("apps/airport-board"), "/apps/airport-board");
});

test("absolute fetches keep the root unless a base path is configured", () => {
  const previous = process.env.NEXT_PUBLIC_BASE_PATH;
  delete process.env.NEXT_PUBLIC_BASE_PATH;
  assert.equal(withBasePath("/api/board"), "/api/board");
  process.env.NEXT_PUBLIC_BASE_PATH = "/apps/airport-board/";
  assert.equal(withBasePath("/api/board"), "/apps/airport-board/api/board");
  assert.equal(withBasePath("/api/board?airport=CGO&refresh=1"), "/apps/airport-board/api/board?airport=CGO&refresh=1");
  assert.equal(withBasePath("/fonts/inter-400.woff2"), "/apps/airport-board/fonts/inter-400.woff2");
  if (previous === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
  else process.env.NEXT_PUBLIC_BASE_PATH = previous;
});
