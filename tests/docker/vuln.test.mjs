import { it } from "vitest";
// tests/fixtures/vuln/make-browser.sh 를 다시 돌려 세 브라우저의 /vuln 을 본다: 합성 자료 결과는 저장본과 같아야 하고,
// 실제 OSV·KEV·EPSS·endoflife.date 에 묻는 실행은 판정만 (인터넷이 필요하다)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkBrowsers, BROWSERS } from "../fixtures/vuln/check.mjs";

const FX = new URL("../fixtures/vuln/", import.meta.url).pathname;

it("세 브라우저의 취약점 검사 (합성 자료·실제 API)", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-vuln-"));
  try {
    execFileSync("sh", [FX + "make-browser.sh", out], { stdio: "ignore" });
    checkBrowsers(out);
    for (const b of BROWSERS) {
      const read = (d) => JSON.parse(fs.readFileSync(path.join(d, `browser-${b}.json`), "utf8")).fake;
      assert.deepEqual(read(out), read(FX), `${b}: 합성 자료 결과가 저장본과 다르다`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 1800000);
