// Node's test runner: `node --test 'scripts/release/*-test.mjs'` at the repository root.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { localFiles, planUpload, run } from "./daemon-assets.mjs";

const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** A directory holding `files` ({name: text}) and `release.json` with the given assets. */
function setup(files, assets) {
  const dir = mkdtempSync(join(tmpdir(), "daemon-assets-"));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const remote = join(dir, "release.json");
  writeFileSync(remote, JSON.stringify({ assets }));
  return { dir, remote };
}

const asset = (name, text, digest = `sha256:${sha256(text)}`) => ({
  name,
  size: text.length,
  digest,
});

describe("planUpload", () => {
  const local = [
    { name: "a.tar.gz", sha256: sha256("A"), size: 1 },
    { name: "SHA256SUMS", sha256: sha256("S"), size: 1 },
  ];

  it("uploads only what the release does not have", () => {
    assert.deepEqual(planUpload({ local, remote: [asset("a.tar.gz", "A")] }), {
      upload: ["SHA256SUMS"],
      conflicts: [],
    });
  });

  it("uploads nothing for a release that already holds the same bytes (a re-run)", () => {
    assert.deepEqual(
      planUpload({ local, remote: [asset("a.tar.gz", "A"), asset("SHA256SUMS", "S")] }),
      { upload: [], conflicts: [] },
    );
  });

  it("names a file whose published digest differs, even at the same size", () => {
    assert.deepEqual(
      planUpload({ local, remote: [asset("a.tar.gz", "B"), asset("SHA256SUMS", "S")] }).conflicts,
      ["a.tar.gz"],
    );
  });

  it("falls back to the size when the release has no digest", () => {
    assert.deepEqual(planUpload({ local, remote: [asset("a.tar.gz", "A", null)] }).conflicts, []);
    assert.deepEqual(
      planUpload({ local, remote: [{ name: "a.tar.gz", size: 2, digest: null }] }).conflicts,
      ["a.tar.gz"],
    );
  });
});

describe("run", () => {
  it("takes only the archives and SHA256SUMS of the directory", () => {
    const { dir } = setup(
      {
        "pi-studio-1.0.0-linux-x64.tar.gz": "x",
        SHA256SUMS: "s",
        "latest.json": "{}",
        "release.json2": "",
      },
      [],
    );
    assert.deepEqual(
      localFiles(dir).map((file) => file.name),
      ["SHA256SUMS", "pi-studio-1.0.0-linux-x64.tar.gz"],
    );
  });

  it("lists the missing files", () => {
    const { dir, remote } = setup({ "pi-studio-1.0.0-linux-x64.tar.gz": "x", SHA256SUMS: "s" }, [
      asset("pi-studio-1.0.0-linux-x64.tar.gz", "x"),
    ]);
    assert.deepEqual(run(["--dir", dir, "--remote", remote]), ["SHA256SUMS"]);
  });

  it("refuses to replace a published archive with different bytes", () => {
    const { dir, remote } = setup({ "pi-studio-1.0.0-linux-x64.tar.gz": "new", SHA256SUMS: "s" }, [
      asset("pi-studio-1.0.0-linux-x64.tar.gz", "old"),
    ]);
    assert.throws(
      () => run(["--dir", dir, "--remote", remote]),
      /pi-studio-1\.0\.0-linux-x64\.tar\.gz.*never replaced/,
    );
  });
});
