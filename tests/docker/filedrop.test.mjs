import { it } from "vitest";
// 홈 화면 파일 넣기: make-browser.sh 로 세 브라우저에서 다시 넣어 보고 저장본과 비교
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkBrowsers, BROWSERS } from "../fixtures/filedrop/check.mjs";

const FX = new URL("../fixtures/filedrop/", import.meta.url).pathname;

it("세 브라우저에서 홈에 넣은 파일이 고른 도구에서 열린다", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-fd-"));
  try {
    execFileSync("sh", [FX + "make-browser.sh", out], { stdio: "ignore" });
    await checkBrowsers(out);
    for (const b of BROWSERS) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, `browser-${b}.json`), "utf8")).cases, JSON.parse(fs.readFileSync(FX + `browser-${b}.json`, "utf8")).cases, b);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 1200000);
