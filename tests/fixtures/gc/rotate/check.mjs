// gclog 회전 로그 검사: 단위 시험(고정 자료)과 Docker 시험(make.sh 로 새로 만든 폴더)이 함께 쓴다
import { expect } from "vitest";
import fs from "node:fs";
import * as G from "../../../../src/lib/gclog.ts";

const io = (R) => ({
  // 파일을 쓴 순서 (make.sh 의 ls -tr)
  order: (dir) =>
    fs
      .readFileSync(R + dir + "/order.txt", "utf8")
      .trim()
      .split("\n")
      .filter((f) => f.startsWith("gc.log")),
  cat: (dir, files) =>
    files.map((f) => fs.readFileSync(R + dir + "/" + f, "utf8")).join(""),
});

/** JDK 21 회전 파일: 실행별·쓴 순서·cat gc.log* 순서 모두 멈춤 합·처리량·할당 속도가 맞고 섞였음을 알린다 */
export function checkJ21(R) {
  const { order, cat } = io(R);
  const files = order("j21");
  // 시작 정보(Version)가 있는 파일이 실행의 시작
  const heads = files.filter((f) => /\] Version: /.test(cat("j21", [f])));
  expect(heads.length).toBe(2);
  const runs = [
    files.slice(0, files.indexOf(heads[1])),
    files.slice(files.indexOf(heads[1])),
  ];
  const per = runs.map((r) => {
    const log = G.parseGcLog(cat("j21", r));
    expect(log.timeBreaks, r.join()).toBe(0);
    expect(log.starts).toBe(1);
    return { log, s: G.summarize(log) };
  });
  const want = {
    count: per[0].s.pause.count + per[1].s.pause.count,
    total: per[0].s.pause.total + per[1].s.pause.total,
    throughput:
      100 -
      ((per[0].s.pause.total + per[1].s.pause.total) /
        ((per[0].s.durationS + per[1].s.durationS) * 1000)) *
        100,
  };
  const glob = [...files].sort(); // 셸의 gc.log* 순서: gc.log 가 맨 앞
  for (const [name, list] of [
    ["쓴 순서", files],
    ["glob", glob],
  ]) {
    const log = G.parseGcLog(cat("j21", list));
    const s = G.summarize(log);
    expect(s.pause.count, name).toBe(want.count);
    expect(s.pause.total).toBeCloseTo(want.total, 6);
    // 구간을 이어 붙인 기간은 실행 기간의 합 (구간 사이 첫 줄까지의 틈만큼 차이)
    expect(Math.abs(s.throughput - want.throughput), name).toBeLessThan(1);
    expect(s.allocRate, name).toBeGreaterThan(
      Math.min(per[0].s.allocRate, per[1].s.allocRate) * 0.95,
    );
    expect(s.allocRate, name).toBeLessThan(
      Math.max(per[0].s.allocRate, per[1].s.allocRate) * 1.05,
    );
    expect(s.youngIntervalS, name).toBeGreaterThan(0);
    expect(log.starts).toBe(2);
    expect(
      G.hints(log, s).some(
        (h) => h.level === "warning" && h.title === "JVM 실행 2번이 섞여 있음",
      ),
      name,
    ).toBe(true);
  }
  // 실행 하나를 거꾸로 붙이면 (뒤 파일 먼저): 시간이 거꾸로 가는 곳 경고
  const back = G.parseGcLog(cat("j21", [...runs[0]].reverse()));
  expect(back.timeBreaks).toBeGreaterThan(0);
  expect(
    G.hints(back, G.summarize(back)).some((h) =>
      /^시간이 거꾸로 가는 곳 \d+군데$/.test(h.title),
    ),
  ).toBe(true);
  expect(G.summarize(back).pause.count).toBe(per[0].s.pause.count);
  // 시작 정보가 없는 뒤쪽 파일만: 컬렉터를 짐작하고 알린다
  const mid = G.parseGcLog(cat("j21", [runs[0][1]]));
  expect(mid.collector).toBe("G1");
  expect(mid.version).toBeUndefined();
  expect(
    G.hints(mid, G.summarize(mid)).some((h) =>
      /^JVM 시작부터의 로그가 아님 \(GC\(\d+\) 부터\)$/.test(h.title),
    ),
  ).toBe(true);
}

/** JDK 8 회전 파일: 파일마다 반복되는 머리말·회전 안내 줄을 읽고, 쓴 순서로 붙이면 끊김 없음 */
export function checkJ8(R) {
  const { order, cat } = io(R);
  const files = order("j8");
  expect(files.length).toBeGreaterThanOrEqual(2);
  const text = cat("j8", files);
  const log = G.parseGcLog(text);
  expect(log.unparsed).toBe(0);
  expect(log.timeBreaks).toBe(0);
  expect(log.collector).toBe("Parallel");
  expect(log.pauses.length).toBe(
    text.split("\n").filter((l) => /: \[(?:GC|Full GC) \(/.test(l)).length,
  );
  expect(text).toMatch(/GC log file (?:created|has reached the maximum size)/);
  // 머리말 없는 조각만 (첫 파일의 GC 줄만): CommandLine 이 없어도 PSYoungGen 으로 Parallel
  const body = cat("j8", [files[0]])
    .split("\n")
    .filter((l) => /^\d{4}-/.test(l))
    .join("\n");
  expect(G.parseGcLog(body).collector).toBe("Parallel");
}
