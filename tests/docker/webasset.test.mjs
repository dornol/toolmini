import { it } from "vitest";
// 웹 자산: make-browser.sh 로 세 브라우저에서 SVG·data URI·파비콘·메타 읽기와 /web 화면을 다시, make.sh 로 Pillow·ImageMagick 이 파비콘을 읽는지 다시
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkBrowsers, checkPages } from "../fixtures/webasset/check.mjs";

const FX = new URL("../fixtures/webasset/", import.meta.url).pathname;

it("세 브라우저: 줄인 SVG·data URI·파비콘·메타, /web 화면", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-wa-"));
  try {
    execFileSync("sh", [FX + "make-browser.sh", out], { stdio: "ignore" });
    await checkBrowsers(out);
    await checkPages(out);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 1200000);

it("Pillow·ImageMagick 이 파비콘을 저장본과 같게 읽는다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-wa2-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    const strip = (s) => s.replace(/^ImageMagick ImageMagick .*$/m, "");
    assert.equal(strip(fs.readFileSync(path.join(out, "decoders.txt"), "utf8")), strip(fs.readFileSync(FX + "decoders.txt", "utf8")));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
