import { it } from "vitest";
// docker stats 읽기: tests/fixtures/docker-stats/make.sh 로 지금 Docker 에서 출력을 다시 받아 저장본과 같은 판정(check.mjs)을 하고,
// make-browser.sh 로 /docker 의 「docker stats」 탭을 Chromium·Firefox·WebKit 에서 본다
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  checkStatsDir,
  checkBrowsers,
} from "../fixtures/docker-stats/check.mjs";

const FX = new URL("../fixtures/docker-stats/", import.meta.url).pathname;

it("지금 Docker 의 docker stats 출력 (--no-stream·-a·json·table·compose·스트리밍)", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-dstats-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    const r = checkStatsDir(out);
    assert.ok(r.snapshots >= 3);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 600000);

it("세 브라우저의 docker stats 탭", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-dstats-b-"));
  try {
    execFileSync("sh", [FX + "make-browser.sh", out], { stdio: "ignore" });
    checkBrowsers(out);
    for (const b of ["chromium", "firefox", "webkit"]) {
      const read = (d) =>
        JSON.parse(fs.readFileSync(path.join(d, `browser-${b}.json`), "utf8"));
      assert.deepEqual(read(out), read(FX), `${b}: 저장본과 다르다`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
