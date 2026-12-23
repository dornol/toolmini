import { it } from "vitest";
// HTML → Markdown: make.sh 로 지금 md 를 cmark-gfm 0.29.0.gfm.13 에 다시 그려 저장한 rendered.json 과 같은지
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FX = new URL("../fixtures/html2md/", import.meta.url).pathname;

it("cmark-gfm 으로 다시 그린 HTML 이 저장본과 같다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-h2m-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "rendered.json"), "utf8")), JSON.parse(fs.readFileSync(FX + "rendered.json", "utf8")));
    assert.equal(fs.readFileSync(path.join(out, "versions.txt"), "utf8"), fs.readFileSync(FX + "versions.txt", "utf8"));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 600000);
