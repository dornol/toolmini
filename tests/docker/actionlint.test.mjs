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

// Dependabot 설정은 actionlint 가 보지 않는다: SchemaStore 의 dependabot-2.0 스키마로 (check-jsonschema 에 들어 있는 것)
it("check-jsonschema 0.33.3 이 .github/dependabot.yml 을 dependabot 스키마로 통과시킨다", () => {
  const r = spawnSync("docker", ["run", "--rm", "-v", `${ROOT}:/repo:ro`, "-w", "/repo", "python:3.13-slim", "sh", "-c", "pip install -q --disable-pip-version-check check-jsonschema==0.33.3 >/dev/null 2>&1 || { echo 'pip install check-jsonschema 실패 (네트워크?)'; exit 2; }; check-jsonschema --builtin-schema vendor.dependabot .github/dependabot.yml"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok -- validation done/);
}, 300000);
