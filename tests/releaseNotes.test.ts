import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanReleaseNotes, getBuiltinHighlightsForVersion, getExactHighlightsForVersion } from "../server/sync/releaseNotes.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

describe("Release notes completeness & extraction", () => {
  it("contains release notes for the current package.json version in RELEASE_NOTES.md and fallback table", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
    const version = String(pkg.version || "").trim();
    assert.ok(version, "package.json must have a version");

    const mdPath = path.join(rootDir, "RELEASE_NOTES.md");
    assert.ok(fs.existsSync(mdPath), "RELEASE_NOTES.md must exist");
    const rawMd = fs.readFileSync(mdPath, "utf8");

    const parsedMd = cleanReleaseNotes(rawMd, version);
    assert.ok(
      parsedMd.highlights.length > 0,
      `RELEASE_NOTES.md must include a '## מה חדש בגרסה ${version}' section with at least one bullet`
    );

    const exact = getExactHighlightsForVersion(version, rootDir);
    assert.ok(
      Array.isArray(exact) && exact.length > 0,
      `server/sync/releaseNotes.ts must define highlights for version ${version}`
    );

    const builtin = getBuiltinHighlightsForVersion(version, rootDir);
    assert.notDeepEqual(builtin, ["שיפורי יציבות, אבטחה וחוויית שימוש במערכת."]);
  });

  it("isolates only the requested version section from RELEASE_NOTES.md without leaking older versions", () => {
    const rawMd = fs.readFileSync(path.join(rootDir, "RELEASE_NOTES.md"), "utf8");
    const v76 = cleanReleaseNotes(rawMd, "1.0.76");
    assert.ok(v76.highlights.some((h) => h.includes("sticky") || h.includes("מקובעת")));
    assert.ok(!v76.highlights.some((h) => h.includes("גלילה אופקית")), "Must not leak 1.0.74 items into 1.0.76");
  });
});
