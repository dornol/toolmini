import { it } from "vitest";
// 큰 입력 한도 기준: make.sh 로 libxml2·tomllib·jsonschema 의 한도를 다시 재어 저장본과 같은지 (오류 문구의 숫자가 이 값이라)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const FX = new URL("../fixtures/limits/", import.meta.url).pathname;

it("libxml2·tomllib·jsonschema 한도가 저장본과 같다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-limits-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "limits.json"), "utf8")), JSON.parse(fs.readFileSync(FX + "limits.json", "utf8")));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 600000);
