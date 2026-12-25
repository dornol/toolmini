import { it } from "vitest";
// tests/fixtures/widgets/make.sh 로 사이트를 빌드해 세 브라우저에서 큰 입력칸·이모지 격자를 다시 해 보고 저장본과 같은지
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { stable } from "../fixtures/widgets/stable.mjs";

const FX = new URL("../fixtures/widgets/", import.meta.url).pathname;

it("큰 입력칸·이모지 격자 (Chromium·Firefox·WebKit)", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-widgets-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    for (const b of ["chromium", "firefox", "webkit"]) {
      const f = `widgets-${b}.json`;
      assert.deepEqual(stable(JSON.parse(fs.readFileSync(path.join(out, f), "utf8"))), stable(JSON.parse(fs.readFileSync(FX + f, "utf8"))), f);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
