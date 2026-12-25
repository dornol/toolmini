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

it("README 의 'Docker 시험 N개' 가 CI 의 참조 재생성 job 이 부르는 파일 수와 같다 (시험을 더할 때 숫자를 빠뜨리지 않게)", () => {
  const ref = wf.jobs.references.steps
    .filter((s) => /vitest run/.test(s.run ?? ""))
    .flatMap((s) => s.run.match(/tests\/docker\/[\w.-]+\.test\.mjs/g));
  const readme = fs.readFileSync(new URL("README.md", ROOT), "utf8");
  const m = /저장한 정답을 실제 엔진으로 다시 만드는 시험 (\d+)개/.exec(readme);
  assert.ok(m, "README 에 시험 개수 문장이 있어야 한다");
  assert.equal(Number(m[1]), ref.length);
});

// CI(references)에서 뺀 Docker 시험과 이유. 위 workflow 머리말의 기준(몇 초~수십 초, DB·Gradle·Maven 빌드·privileged·바깥 사이트에 기대지 않음)에
// 맞지 않는 것: 사람이 npm run test:docker 로 돌린다. 2026-12 에 42개를 모두 돌려 보고 정함 (그때 imageconv·imageops 는 TypeScript 7 로 고장 나 있었다)
const DB = "DB 를 띄움";
const BUILD = "Maven·Gradle 빌드";
const PRIV = "privileged 컨테이너";
const NET = "바깥 사이트 상태에 기댐";
const SLOW = "1분 넘게 걸림";
const NOT_IN_CI = {
  csvexport: DB, dbverify: DB, fakedata: DB, sqlbind: DB, "explain-scen": DB, escape: DB,
  bootrewrite: BUILD, codegen: BUILD, mime: BUILD, http: BUILD, curl: BUILD, sechead: BUILD,
  "metrics-interval": BUILD, verrange: BUILD, "jasypt-java": BUILD,
  docker: PRIV, "docker-stats-k8s": PRIV, dockerdf: PRIV, k8s: PRIV, ssh: PRIV, systemd: PRIV,
  links: NET, gfmspec: NET, dmp: NET, "hwp-samples": NET, naming: NET, vuln: NET, "vuln-locks": NET, baseimage: NET,
  "histo-scenarios": SLOW, hserr: SLOW,
};

it("모든 Docker 시험은 CI 에 있거나 NOT_IN_CI 에 이유와 함께 있다 (둘 다는 안 됨): 새 시험이 조용히 CI 에서 빠지지 않게", () => {
  const inCi = new Set(
    Object.values(wf.jobs).flatMap((j) =>
      j.steps
        .filter((s) => /vitest run/.test(s.run ?? ""))
        .flatMap((s) => s.run.match(/tests\/docker\/[\w.-]+\.test\.mjs/g))
        .map((f) => f.replace(/^tests\/docker\/|\.test\.mjs$/g, "")),
    ),
  );
  const all = fs.readdirSync(new URL("tests/docker/", ROOT)).filter((f) => f.endsWith(".test.mjs")).map((f) => f.replace(/\.test\.mjs$/, ""));
  assert.deepEqual(all.filter((n) => !inCi.has(n) && !(n in NOT_IN_CI)), [], "CI 에도 NOT_IN_CI 에도 없음");
  assert.deepEqual(all.filter((n) => inCi.has(n) && n in NOT_IN_CI), [], "CI 에 있는데 NOT_IN_CI 에도");
  assert.deepEqual(Object.keys(NOT_IN_CI).filter((n) => !all.includes(n)), [], "NOT_IN_CI 에 없는 시험 이름");
  assert.ok(Object.values(NOT_IN_CI).every((r) => [DB, BUILD, PRIV, NET, SLOW].includes(r)));
});
