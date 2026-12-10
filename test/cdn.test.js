// Checks the libraries loaded from jsDelivr.
//
// Every "https://cdn.jsdelivr.net/npm/<package>@<version>/<file>" in the
// site must come with an integrity hash, and the same version must be
// pinned in package.json. The hash is compared with the file from npm,
// which is exactly what jsDelivr serves. To update a library, bump the
// version in both places, run `npm install`, and copy the hash this test
// prints.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { root } from "./programs.js";

const rootPath = fileURLToPath(root);
const pkg = JSON.parse(readFileSync(join(rootPath, "package.json"), "utf8"));

// Site sources that can contain script tags or script URLs.
const SKIP = new Set(["node_modules", "_site", ".git", "test", ".jekyll-cache"]);
const sources = function* (dir = rootPath) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (/\.(html|md|js|adoc)$/.test(entry.name)) yield path;
  }
};

const CDN_URL =
  /https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[\w.-]+\/)?[\w.-]+)@([\w.-]+)\/([\w./-]+)/g;

const uses = [...sources()].flatMap((path) => {
  const text = readFileSync(path, "utf8");
  return [...text.matchAll(CDN_URL)].map((m) => ({
    where: path.slice(rootPath.length),
    name: m[1],
    version: m[2],
    file: m[3],
    // The integrity hash written right after the URL (same tag/statement).
    integrity: text.slice(m.index, m.index + 400).match(/sha384-[A-Za-z0-9+/=]+/)?.[0],
  }));
});

const sri = (path) =>
  "sha384-" + createHash("sha384").update(readFileSync(path)).digest("base64");

test("the site loads libraries from jsDelivr", () => {
  assert.ok(uses.length >= 4, JSON.stringify(uses));
});

for (const use of uses) {
  test(`${use.where}: ${use.name}@${use.version}/${use.file}`, () => {
    assert.equal(
      pkg.devDependencies[use.name],
      use.version,
      `pin ${use.name} to ${use.version} in package.json`,
    );
    const expected = sri(join(rootPath, "node_modules", use.name, use.file));
    assert.equal(use.integrity, expected, `integrity should be ${expected}`);
  });
}

test("ace-code (used for tests) has the version of ace-builds (the site)", () => {
  assert.equal(pkg.devDependencies["ace-code"], pkg.devDependencies["ace-builds"]);
});
