import { it } from "vitest";
// docker system df 읽기: tests/fixtures/dockerdf/make.sh 로 빈 Docker(docker:29-dind) 안에 이미지·컨테이너·볼륨·빌드 캐시를 다시 만들고
// 정리 명령을 하나씩 돌려, 내다본 양과 실제로 줄어든 양이 맞는지 (check.mjs 의 checkDfDir). privileged 컨테이너라 CI 에서는 돌리지 않는다
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkDfDir } from "../fixtures/dockerdf/check.mjs";

const FX = new URL("../fixtures/dockerdf/", import.meta.url).pathname;

it("빈 Docker 안의 docker system df 와 정리 명령 7개", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-df-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    assert.equal(checkDfDir(out).length, 7);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
