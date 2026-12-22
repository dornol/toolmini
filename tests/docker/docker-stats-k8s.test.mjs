import { it } from "vitest";
// kubectl top pods 읽기: tests/fixtures/docker-stats/make-k8s.sh 로 k3s(metrics-server)에 한도가 다른 파드를 띄워 지금 다시 받은 출력이 저장본과 같은 판정(check.mjs 의 checkK8sDir)인지.
// privileged 컨테이너(k3s)라 CI 에서는 돌리지 않는다
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkK8sDir } from "../fixtures/docker-stats/check.mjs";

const FX = new URL("../fixtures/docker-stats/", import.meta.url).pathname;

it("k3s 의 kubectl top pods (파드·--containers·-A)와 한도 목록", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-ktop-"));
  try {
    execFileSync("sh", [FX + "make-k8s.sh", out], { stdio: "ignore" });
    assert.equal(checkK8sDir(out).pods, 4);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 900000);
