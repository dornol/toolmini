import { it } from "vitest";
// tests/fixtures/vuln/os/make.sh 를 다시 돌려 실제 Debian·Ubuntu·Alpine·Rocky 이미지에서 설치 목록과 버전 비교 정답을 새로 받고,
// 도구가 그 목록을 남김없이 읽는지·버전 비교가 dpkg·rpm·apk 와 같은지 본다 (이미지가 바뀌면 목록·버전도 바뀌므로 저장본과 비교하지 않는다)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkOsDir } from "../fixtures/vuln/os/check.mjs";

it("실제 배포판의 설치 목록·버전 비교", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-vuln-os-"));
  try {
    execFileSync("sh", [new URL("../fixtures/vuln/os/make.sh", import.meta.url).pathname, out], { stdio: ["ignore", "ignore", "inherit"] });
    checkOsDir(out);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
