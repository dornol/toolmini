import { it } from "vitest";
// NanoID: make.sh 로 npm nanoid 5 에서 다시 만든 ID 가 저장본(ref.json)과 같은지
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FX = new URL("../fixtures/nanoid/", import.meta.url).pathname;

it("npm nanoid 가 다시 만든 ID 가 저장본과 같다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-nano-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    assert.equal(fs.readFileSync(path.join(out, "ref.json"), "utf8"), fs.readFileSync(FX + "ref.json", "utf8"));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 300000);
