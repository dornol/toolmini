// make.sh 가 빈 Docker(docker:dind) 안에서 받은 docker system df 와, 정리 명령을 실제로 돌려 본 결과를 dockerdf.ts 가 맞게 읽고 맞게 내다보는지.
// 저장한 자료(단위 테스트)와 지금 다시 받은 자료(tests/docker/dockerdf.test.mjs)에 똑같이 쓴다. 크기는 docker 가 4자리로 찍어 1% 안쪽으로 본다
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as D from "../../../src/lib/dockerdf.ts";

const MB = 1e6;
const near = (a, b, what) =>
  assert.ok(
    Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.01 + 5000,
    `${what}: ${a} ≠ ${b}`,
  );
/** "Total reclaimed space: 10.01MB" · builder prune 의 "Total:	60.05MB" */
const reclaimed = (s) =>
  D.parseDf(
    `TYPE TOTAL ACTIVE SIZE RECLAIMABLE\nImages 0 0 ${/Total(?: reclaimed space)?:\s*(\S+)/.exec(s)[1]} 0B`,
  ).summary[0].size;

export function checkDfDir(dir) {
  const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
  // 처음 상태: 요약·JSON·-v 가 같은 수
  const s1 = D.parseDf(read("df.txt"));
  const s2 = D.parseDf(read("df.json"));
  assert.deepEqual(s1.skipped, []);
  assert.deepEqual(s1.summary, s2.summary);
  assert.deepEqual(
    s1.summary.map((s) => s.type),
    ["Images", "Containers", "Local Volumes", "Build Cache"],
  );
  const v = D.parseDf(read("df-v.txt"));
  assert.deepEqual(v.skipped, []);
  assert.deepEqual(
    v.images.map((i) => `${i.repo}:${i.tag}:${i.containers}`).sort(),
    ["<none>:<none>:0", "app:1:1", "app:2:1", "busybox:1.37:0", "tool:1:1"],
  );
  assert.deepEqual(
    v.containers.map((c) => [c.name, c.image, c.running, c.volumes]).sort(),
    [
      ["job", "app:2", false, 0],
      ["once", "tool:1", false, 0],
      ["web", "app:1", true, 1],
    ],
  );
  assert.match(
    v.containers.find((c) => c.name === "job").status,
    /^Exited \(0\)/,
  );
  assert.deepEqual(
    v.volumes.map((x) => [x.anonymous ? "anon" : x.name, x.links]).sort(),
    [
      ["anon", 0],
      ["db-data", 1],
      ["old-cache", 0],
    ],
  );
  assert.ok(v.cache.length >= 5 && v.cacheTotal > 100 * MB);
  // -v 로 셈한 것이 요약과 같다 (컨테이너·볼륨·쓰지 않는 이미지)
  const own = D.analyzeDf({ ...v, summary: [] }).totals;
  for (const k of ["Containers", "Local Volumes"])
    near(
      own.find((t) => t.type === k).size,
      s1.summary.find((t) => t.type === k).size,
      k,
    );
  near(
    own.find((t) => t.type === "Images").reclaimable,
    s1.summary.find((t) => t.type === "Images").reclaimable,
    "Images reclaimable",
  );

  // 정리 명령마다: 바로 앞 상태(요약 + -v)로 내다본 양
  const steps = fs
    .readdirSync(path.join(dir, "steps"))
    .filter((f) => f.endsWith(".out.txt"))
    .sort();
  assert.equal(steps.length, 7);
  const sumOf = (f) => D.parseDf(read(`steps/${f}`)).summary;
  const files = fs
    .readdirSync(path.join(dir, "steps"))
    .filter((f) => f.endsWith(".sum.txt"))
    .sort();
  const seen = [];
  steps.forEach((f, k) => {
    const base = f.replace(".out.txt", "");
    const cmd =
      "docker " +
      base
        .replace(/^\d+-/, "")
        .replace(/--a$/, " -a")
        .replace(/-/, " ")
        .replace(/^(\w+) (.*)$/, "$1 $2");
    const a = D.analyzeDf(
      D.parseDf(
        read(`steps/${base}.sum.txt`) + "\n" + read(`steps/${base}.before.txt`),
      ),
    );
    const c = a.commands.find((x) => x.cmd === cmd);
    assert.ok(c, `${cmd} 를 제안하지 않음`);
    const got = reclaimed(read(`steps/${f}`));
    const before = sumOf(files[k]);
    const after = sumOf(files[k + 1]);
    const drop = (t) =>
      before.find((s) => s.type === t).size -
      after.find((s) => s.type === t).size;
    if (/image prune/.test(cmd)) {
      // Images 크기는 내다본 만큼 줄지만 명령이 알리는 양은 절반쯤, 나머지는 빌드 캐시가 붙잡는다
      near(c.bytes, drop("Images"), `${cmd}: Images 크기 감소`);
      if (c.bytes > MB) {
        assert.ok(got < c.bytes * 0.75, `${cmd}: 알린 양 ${got}`);
        const cacheBefore = before.find(
          (s) => s.type === "Build Cache",
        ).reclaimable;
        const cacheAfter = after.find(
          (s) => s.type === "Build Cache",
        ).reclaimable;
        near(
          cacheAfter - cacheBefore,
          c.bytes,
          `${cmd}: Build Cache RECLAIMABLE 증가`,
        );
      }
    } else near(c.bytes, got, cmd);
    seen.push([cmd, Math.round(c.bytes / MB)]);
  });
  // 익명 볼륨만 지우는 volume prune 은 요약(이름 붙은 것까지 센 값)보다 작다
  const vp = sumOf(files[2]).find(
    (s) => s.type === "Local Volumes",
  ).reclaimable;
  assert.ok(reclaimed(read(steps[2] ? `steps/${steps[2]}` : "")) < vp);
  return seen;
}
