import { it } from "vitest";
// 보안 헤더: make-browser.sh 로 세 브라우저에 헤더를 다시 걸어 보고, make.sh 로 Spring Boot 3.5·4.2·nginx 에 만든 설정을 다시 넣어 저장본과 비교
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkBrowsers, BROWSERS } from "../fixtures/sechead/check.mjs";

const FX = new URL("../fixtures/sechead/", import.meta.url).pathname;

it("세 브라우저가 CSP·iframe·Referer·쿠키를 예상대로 다룬다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-sh-"));
  try {
    execFileSync("sh", [FX + "make-browser.sh", out], { stdio: "ignore" });
    checkBrowsers(out);
    for (const b of BROWSERS) {
      const strip = (o) => ({ ...o, version: undefined });
      assert.deepEqual(strip(JSON.parse(fs.readFileSync(path.join(out, `browser-${b}.json`), "utf8"))), strip(JSON.parse(fs.readFileSync(FX + `browser-${b}.json`, "utf8"))), b);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);

it("만든 Spring Security·nginx 설정의 응답이 저장본과 같다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-sh2-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    for (const f of ["boot3.plain.txt", "boot3.custom.txt", "boot4.plain.txt", "boot4.custom.txt", "nginx-1.24.txt"]) assert.equal(fs.readFileSync(path.join(out, f), "utf8"), fs.readFileSync(FX + f, "utf8"), f);
    // 최신 nginx 는 버전이 움직이므로 헤더만
    const strip = (s) => s.replace(/^Server: .*$/m, "");
    assert.equal(strip(fs.readFileSync(path.join(out, "nginx-latest.txt"), "utf8")), strip(fs.readFileSync(FX + "nginx-latest.txt", "utf8")));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 1800000);
