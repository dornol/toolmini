import { it } from "vitest";
// tests/fixtures/mddocx: make.sh(pandoc·LibreOffice·Open XML SDK)와 make-browser.sh(세 브라우저의 「DOCX 저장」)를 다시 돌려
// 저장본과 같은지(브라우저 결과는 판정만: 버전·글꼴에 따라 그림 크기가 몇 px 다르다) 본다
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkMdDocx, checkBrowsers } from "../fixtures/mddocx/check.mjs";
import { EXAMPLES } from "../../src/lib/mermaid.ts";

const FX = new URL("../fixtures/mddocx/", import.meta.url).pathname;

it("pandoc·LibreOffice·Open XML SDK 결과가 저장본과 같다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-mddocx-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    const files = fs.readdirSync(out).sort();
    assert.equal(files.length, 4 * 6 + 3, files.join(" ")); // 경우마다 pandoc·ref·lo·notes, 그리고 lo-pages·validate·versions
    for (const f of files)
      assert.equal(
        fs.readFileSync(path.join(out, f), "utf8"),
        fs.readFileSync(FX + f, "utf8"),
        f,
      );
    checkMdDocx(out);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 1800000);

it("세 브라우저의 「DOCX 저장」", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-mddocx-b-"));
  try {
    execFileSync("sh", [FX + "make-browser.sh", out], { stdio: "ignore" });
    checkBrowsers(out, EXAMPLES);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 1800000);
