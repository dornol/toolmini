import { it } from "vitest";
// GitHub Actions 워크플로(.github/workflows/*.yml)를 actionlint(shellcheck 포함)로: 문법·식·run 스크립트 (refresh-data.yml 처럼 매달 한 번만 도는 것도 미리)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const ROOT = new URL("../../", import.meta.url).pathname;

it("actionlint 1.7.9 가 모든 워크플로에서 아무것도 찾지 않는다", () => {
  const r = spawnSync("docker", ["run", "--rm", "-v", `${ROOT}:/repo:ro`, "-w", "/repo", "rhysd/actionlint:1.7.9", "-no-color", "-oneline"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), "");
}, 300000);
