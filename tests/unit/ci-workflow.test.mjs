// .github/workflows/docker-tests.yml: CI 가 부르는 Docker 시험 파일이 모두 있는지 (이름을 바꾸면 CI 가 조용히 아무것도 안 돌 수 있다)
import { it } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse } from "yaml";

const ROOT = new URL("../../", import.meta.url);
const wf = parse(
  fs.readFileSync(new URL(".github/workflows/docker-tests.yml", ROOT), "utf8"),
);

it("CI 의 Docker 시험 파일이 모두 있고, 사이트 점검은 push 마다·참조 재생성은 주마다 돈다", () => {
  const files = Object.values(wf.jobs).flatMap((j) =>
    j.steps
      .filter((s) => /vitest run/.test(s.run ?? ""))
      .flatMap((s) => s.run.match(/tests\/docker\/[\w.-]+\.test\.mjs/g)),
  );
  assert.ok(files.length >= 30, `${files.length}`);
  for (const f of files) assert.ok(fs.existsSync(new URL(f, ROOT)), f);
  assert.equal(new Set(files).size, files.length, "같은 시험을 두 번");
  for (const j of Object.values(wf.jobs))
    assert.equal(
      j.steps.find((s) => /vitest run/.test(s.run ?? "")).env.DOCKER_TESTS,
      1,
    );
  assert.ok(
    wf.jobs.site.steps.some((s) => /site-pages\.test\.mjs/.test(s.run ?? "")),
  );
  assert.equal(wf.jobs.site.if, undefined);
  assert.match(wf.jobs.references.if, /!= 'push'/);
  assert.ok(
    wf.on.schedule?.length && "push" in wf.on && "workflow_dispatch" in wf.on,
  );
});
