import { it } from "vitest";
// 홈 「아무거나 붙여 넣기」: tests/fixtures/paste/make-browser.sh 로 사이트를 빌드해 Chromium·Firefox·WebKit 에서 다시 보고 판정(check.mjs)과 저장본 비교
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkBrowsers, BROWSERS } from "../fixtures/paste/check.mjs";

const FX = new URL("../fixtures/paste/", import.meta.url).pathname;

it("세 브라우저의 홈 붙여 넣기 → 도구 화면", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-paste-b-"));
  try {
    execFileSync("sh", [FX + "make-browser.sh", out], { stdio: "ignore" });
    checkBrowsers(out);
    for (const b of BROWSERS) {
      const read = (d) => JSON.parse(fs.readFileSync(path.join(d, `browser-${b}.json`), "utf8"));
      assert.deepEqual(read(out), read(FX), `${b}: 저장본과 다르다`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
