import { it } from "vitest";
// 테스트 이미지 생성: make.sh 로 Pillow·ImageMagick·exiftool·rsvg·Java 8·21 결과를 다시 받아 저장본과 비교, make-browser.sh 로 세 브라우저에서 다시 받기
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkBrowsers, BROWSERS } from "../fixtures/imagegen/check.mjs";

const FX = new URL("../fixtures/imagegen/", import.meta.url).pathname;

it("Pillow·ImageMagick·exiftool·rsvg-convert·Java ImageIO 가 읽은 결과가 저장본과 같다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-imggen-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    for (const f of ["cases.json", "ref.json", "ref-java8.json", "ref-java21.json"]) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, f), "utf8")), JSON.parse(fs.readFileSync(FX + f, "utf8")), f);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);

it("세 브라우저의 /image-gen 이 node 와 같은 파일을 낸다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-imggen-b-"));
  try {
    execFileSync("sh", [FX + "make-browser.sh", out], { stdio: "ignore" });
    checkBrowsers(out);
    for (const b of BROWSERS) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, `browser-${b}.json`), "utf8")), JSON.parse(fs.readFileSync(FX + `browser-${b}.json`, "utf8")), b);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
