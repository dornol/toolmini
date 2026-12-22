// make.sh 가 실제 Docker 로 받은 docker stats 출력을 dockerstats.ts 가 맞게 읽는지 본다.
// 저장한 자료(단위 테스트)와 지금 다시 받은 자료(tests/docker/docker-stats.test.mjs)에 똑같이 쓴다. 값은 잴 때마다 조금씩 달라 한도·판정 위주로 본다
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as S from "../../../src/lib/dockerstats.ts";

const Mi = 1024 ** 2;
const near = (a, b, what) =>
  assert.ok(Math.abs(a - b) <= Math.max(a, b) * 0.001, `${what}: ${a} ≠ ${b}`);

export function checkStatsDir(dir) {
  const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
  const { host } = JSON.parse(read("meta.json"));
  const by = (a) => Object.fromEntries(a.items.map((x) => [x.row.name, x]));

  // --no-stream: 한도 100m·600m·64m 와 한도 없음(호스트 메모리)
  const p = S.parseStats(read("nostream.txt"));
  assert.deepEqual(p.skipped, []);
  assert.equal(p.snapshots.length, 1);
  const rows = Object.fromEntries(p.snapshots[0].rows.map((r) => [r.name, r]));
  assert.deepEqual(Object.keys(rows).sort(), [
    "tms-a",
    "tms-b",
    "tms-c",
    "tms-hot",
  ]);
  assert.equal(rows["tms-a"].limit, 100 * Mi);
  assert.equal(rows["tms-b"].limit, 600 * Mi);
  assert.equal(rows["tms-hot"].limit, 64 * Mi);
  near(rows["tms-c"].limit, host, "tms-c 한도 = 호스트 메모리");
  assert.match(rows["tms-a"].id, /^[0-9a-f]{12}$/);
  // /dev/shm 에 쓴 50MB 가 MEM USAGE 에 들어간다
  assert.ok(
    rows["tms-b"].usage > 47 * Mi && rows["tms-b"].usage < 60 * Mi,
    String(rows["tms-b"].usage),
  );
  // docker 가 찍은 MEM % 와 계산한 사용률이 같다
  for (const r of Object.values(rows))
    assert.ok(Math.abs((r.usage / r.limit) * 100 - r.memPct) < 0.05, r.name);

  // 호스트 메모리를 모르면 한도 없는 컨테이너가 하나뿐이라 짐작하지 않는다
  const a0 = S.analyze(p);
  assert.equal(a0.host, null);
  assert.ok(a0.notes.some((n) => /호스트 메모리를 넣으세요/.test(n.text)));
  // 넣으면 tms-c 가 한도 없음, tms-hot(60MB / 64m) 은 위험
  const a1 = S.analyze(p, { host });
  const x1 = by(a1);
  assert.equal(x1["tms-c"].noLimit, true);
  assert.equal(x1["tms-c"].level, "warn");
  assert.equal(x1["tms-c"].pct, null);
  assert.equal(x1["tms-hot"].level, "error");
  assert.ok(x1["tms-hot"].pct >= 90);
  assert.equal(x1["tms-a"].level, "ok");
  assert.equal(a1.items[0].row.name, "tms-hot");
  assert.equal(a1.limited, 3);
  assert.equal(a1.limitSum, 764 * Mi);
  assert.equal(a1.noLimit, 1);

  // -a: 멈춘 컨테이너(0B / 0B), 한도 없음과 호스트보다 큰 -m 20g 은 둘 다 호스트 메모리로 찍혀 짐작할 수 있다
  const a2 = S.analyze(S.parseStats(read("all.txt")));
  const x2 = by(a2);
  assert.equal(a2.host?.from, "guess");
  near(a2.host.bytes, host, "짐작한 호스트 메모리");
  assert.equal(x2["tms-d"].stopped, true);
  assert.equal(x2["tms-c"].noLimit, true);
  assert.equal(x2["tms-big"].noLimit, true);
  assert.equal(x2["tms-a"].noLimit, false);
  assert.deepEqual([a2.running, a2.stopped, a2.noLimit], [3, 1, 2]);

  // --format json: 같은 컨테이너, 같은 한도
  const pj = S.parseStats(read("json.txt"));
  assert.deepEqual(pj.skipped, []);
  assert.deepEqual(
    pj.snapshots[0].rows.map((r) => [r.name, r.limit]),
    [
      ["tms-a", 100 * Mi],
      ["tms-b", 600 * Mi],
      ["tms-hot", 64 * Mi],
    ],
  );
  assert.match(pj.snapshots[0].rows[0].id, /^[0-9a-f]{12}$/);

  // --format 'table …': 머리줄로 열을 찾는다
  const c1 = S.parseStats(read("custom.txt")).snapshots[0].rows;
  assert.deepEqual(
    c1.map((r) => [r.name, r.limit, r.cpu]),
    [
      ["tms-a", 100 * Mi, null],
      ["tms-c", c1[1].limit, null],
    ],
  );
  near(c1[1].limit, host, "custom tms-c");
  const c2 = S.parseStats(read("custom2.txt")).snapshots[0].rows;
  assert.deepEqual(
    c2.map((r) => [r.name, r.limit, typeof r.cpu]),
    [["tms-a", 100 * Mi, "number"]],
  );

  // docker compose stats: 같은 표
  const xc = by(S.analyze(S.parseStats(read("compose.txt")), { host }));
  assert.equal(xc["tmsc-web-1"].row.limit, 64 * Mi);
  assert.equal(xc["tmsc-worker-1"].noLimit, true);

  // 스트리밍 파일: 화면 지우기 코드 사이의 표마다 스냅숏, 느는 컨테이너만 계속 늘었다고 짚는다
  const ps = S.parseStats(read("stream.txt"));
  assert.deepEqual(ps.skipped, []);
  assert.ok(ps.snapshots.length >= 3, String(ps.snapshots.length));
  const as = S.analyze(ps);
  const xs = by(as);
  assert.equal(xs["tms-grow"].trend.rising, true);
  assert.ok(xs["tms-grow"].trend.last - xs["tms-grow"].trend.first >= 4 * 1e6);
  assert.equal(xs["tms-a"].trend.rising, false);
  assert.ok(
    xs["tms-grow"].notes.some(
      (n) => n.level === "warn" && /잴 때마다 늘었습니다/.test(n.text),
    ),
  );

  // MEM USAGE = API 의 usage - inactive_file
  const api = JSON.parse(read("api.json"));
  const [cli] = api.cli.split(" / ");
  const got = S.parseSize(cli);
  const want = api.usage - api.inactive_file;
  // CLI 는 유효숫자 4자리로 찍는다
  assert.ok(Math.abs(got - want) / want < 0.001, `${cli} ≠ ${want}`);
  return { host, snapshots: ps.snapshots.length };
}

export const BROWSERS = ["chromium", "firefox", "webkit"];

/** make-browser.sh 결과: 세 브라우저가 같은 화면 글을 내고, 판정이 맞다 */
export function checkBrowsers(dir) {
  const read = (b) =>
    JSON.parse(fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"));
  const [c, ...rest] = BROWSERS.map(read);
  for (const o of rest)
    assert.deepEqual(
      { ...o, which: c.which },
      c,
      `${o.which} 가 chromium 과 다르다`,
    );
  assert.deepEqual(c.errors, []);
  const names = (r) => r.rows.map((x) => x.cells[0]);
  // 예시: 위험 → 주의(사용률) → 주의(한도 없음) → 여유, 한도 없는 두 컨테이너로 호스트 메모리를 짐작
  assert.deepEqual(names(c.sample), [
    "위험shop-batch-1",
    "주의shop-api-1",
    "주의shop-db-1",
    "주의shop-redis-1",
    "여유shop-mail-1",
  ]);
  assert.match(
    c.sample.summary,
    /호스트 메모리 15\.53 GiB \(한도 없는 컨테이너의 LIMIT\)/,
  );
  assert.deepEqual(c.sample.rows[0].cells.slice(1, 5), [
    "958.6 MiB",
    "1 GiB",
    "93.6%",
    "65.4 MiB",
  ]);
  // 세 번 잰 예시: 늘어난 컨테이너만 짚고, 한도가 모두 딱 떨어지면 호스트 메모리를 묻지 않는다
  assert.match(c.trend.snaps, /^3번 잰 결과/);
  assert.deepEqual(c.trend.notes, []);
  assert.deepEqual(
    c.trend.rows.map((x) => [x.cells[0], x.cells[5]]),
    [
      ["주의shop-api-1", "+89.4 MiB"],
      ["여유shop-worker-1", "+1.5 MiB"],
    ],
  );
  // 실제 출력: 호스트 메모리를 넣기 전에는 모름, 넣으면("Total Memory: …" 그대로) tms-c 가 한도 없음
  assert.match(c.realNoHost, /호스트 메모리 모름/);
  assert.match(c.real.summary, /\(넣은 값\)/);
  assert.deepEqual(names(c.real), [
    "위험tms-hot",
    "주의tms-c",
    "여유tms-b",
    "여유tms-a",
  ]);
  assert.equal(c.real.rows[1].cells[2], "없음");
  // -a: 멈춘 컨테이너와 -m 20g
  assert.deepEqual(names(c.all), [
    "주의tms-big",
    "주의tms-c",
    "참고tms-d",
    "여유tms-a",
  ]);
  assert.equal(c.all.rows[2].cells[2], "멈춤");
  // 스트리밍 파일 (Firefox·WebKit 은 ESC 를 버린다)
  assert.match(c.stream.snaps, /^\d+번 잰 결과/);
  assert.equal(c.stream.rows[0].cells[0], "주의tms-grow");
  assert.match(c.stream.rows[0].notes[0], /잴 때마다 늘었습니다/);
  assert.deepEqual(
    c.stream.rows.map((x) => x.cells.at(-2)),
    ["2", "1"],
  );
  // JVM 힙 계산으로: 512 MiB 한도 → JVM 메모리 탭, 기본값이면 힙 128 MiB
  assert.deepEqual(c.jvm, { mem: "512m", heap: "128 MiB", tab: "JVM 메모리" });
  // 홈 화면에 붙여 넣으면 docker stats 탭으로
  assert.match(c.home, /^Docker · 컨테이너 docker stats 탭 확실/);
  assert.deepEqual([c.homeTab, c.homeRows], ["docker stats", 4]);
}
