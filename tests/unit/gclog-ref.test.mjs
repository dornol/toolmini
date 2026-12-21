// /gclog 통계를 남이 계산한 값과 맞춘다 (tests/fixtures/gc/ref/make.sh):
//   Python 3.13 으로 따로 쓴 계산(ref.py → stats.json), GCViewer 1.36 이 읽은 멈춤 하나하나(gcviewer.json)
// 회전된 로그 (tests/fixtures/gc/rotate/make.sh): JDK 21 -Xlog filecount·filesize, JDK 8 UseGCLogFileRotation 으로 두 번 실행한 실제 파일
import { it, expect } from "vitest";
import fs from "node:fs";
import * as G from "../../src/lib/gclog.ts";

const D = new URL("../fixtures/gc/", import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, "utf8");
const LOGS = fs
  .readdirSync(D)
  .filter((f) => f.endsWith(".log"))
  .sort();

it("27개 로그: 멈춤 수·합·최대·p50/p95/p99·기간·처리량이 Python 계산과 같다", () => {
  const ref = JSON.parse(read("ref/stats.json"));
  expect(Object.keys(ref).sort()).toEqual(LOGS);
  for (const f of LOGS) {
    const s = G.summarize(G.parseGcLog(read(f)));
    const r = ref[f];
    expect(s.pause.count, f).toBe(r.count);
    for (const [k, v] of [
      ["total", s.pause.total],
      ["max", s.pause.max],
      ["p50", s.pause.p50],
      ["p95", s.pause.p95],
      ["p99", s.pause.p99],
      ["durationS", s.durationS],
      ["throughput", s.throughput],
    ])
      expect(Math.abs(v - r[k]), `${f} ${k}: ${v} vs ${r[k]}`).toBeLessThan(
        0.002,
      );
  }
});

it("GCViewer 1.36 과 멈춤 하나하나가 같다 (다른 곳은 GCViewer 가 모르는 형식만)", () => {
  const gv = JSON.parse(read("ref/gcviewer.json"));
  const why = {};
  for (const f of LOGS) {
    const ours = G.parseGcLog(read(f)).pauses;
    const ev = gv[f] ?? [];
    // 시각이 같은 것부터 짝짓고, 남은 것은 1.5ms 안에서 (같은 길이의 이웃 멈춤을 가로채지 않게)
    const used = new Set(),
      matched = new Set();
    for (const tol of [1e-9, 0.0015])
      ours.forEach((p, k) => {
        if (matched.has(k)) return;
        const i = ev.findIndex(
          (e, j) =>
            !used.has(j) &&
            Math.abs(e[1] - p.t) <= tol &&
            Math.abs(e[2] - p.ms) < 0.002,
        );
        if (i >= 0) (used.add(i), matched.add(k));
      });
    const onlyOurs = ours.filter((_, k) => !matched.has(k));
    const onlyGv = ev.filter((_, j) => !used.has(j));
    // ZGC: GCViewer 1.36 은 Pause 단계를 읽지 않고 "Garbage Collection (…)" 사이클 전체 시간을 멈춤으로 센다 (세대 ZGC 는 아예 못 읽음)
    if (/-z/.test(f)) {
      expect(
        ours.every((p) => /Pause (Mark|Relocate)/.test(p.name)),
        f,
      ).toBe(true);
      expect(
        onlyGv.every((e) => /^GarbageCollection/.test(e[0])),
        f,
      ).toBe(true);
      continue;
    }
    // G1: JDK 21 부터 "(Evacuation Failure)"·"(Evacuation Failure: Allocation)" 로 바뀐 멈춤 줄을 GCViewer 가 읽지 못한다
    for (const p of onlyOurs)
      expect(p.flags.join() + p.name, `${f} 우리만: ${p.t} ${p.name}`).toMatch(
        /Evacuation Failure/,
      );
    // JDK 17 G1 의 "GC(n) To-space exhausted" 줄을 GCViewer 는 0ms Young GC 로 따로 센다
    for (const e of onlyGv) expect(e[2], `${f} GCViewer 만: ${e}`).toBe(0);
    if (onlyOurs.length) why[f] = "evacuation-failure";
    if (onlyGv.length) why[f] = "to-space-0ms";
  }
  expect(why).toEqual({
    "j17-g1-gconly.log": "to-space-0ms",
    "j21-g1-leak.log": "evacuation-failure",
    "j21-g1.log": "evacuation-failure",
    "j25-g1-gconly.log": "evacuation-failure",
    "j25-g1.log": "evacuation-failure",
  });
});

import { checkJ21, checkJ8 } from "../fixtures/gc/rotate/check.mjs";
const R = D + "rotate/";
it("JDK 21 회전 파일: 실행별·쓴 순서·cat gc.log* 순서 모두 멈춤 합·처리량·할당 속도가 맞고 섞였음을 알린다", () =>
  checkJ21(R));
it("JDK 8 회전 파일: 파일마다 반복되는 머리말·회전 안내 줄을 읽고, 쓴 순서로 붙이면 끊김 없음", () =>
  checkJ8(R));

it("컬렉터 짐작: 시작 줄을 잘라 낸 통합 로깅 로그", () => {
  const strip = (f) =>
    read(f)
      .split("\n")
      .filter((l) => !/\] Using |gc,init/.test(l))
      .join("\n");
  for (const [f, want] of [
    ["j21-g1.log", "G1"],
    ["j21-parallel.log", "Parallel"],
    ["j21-serial.log", "Serial"],
    ["j21-shen.log", "Shenandoah"],
    ["j21-z.log", "Z Garbage Collector"],
    ["j21-zgen.log", "Z Garbage Collector"],
  ])
    expect(G.parseGcLog(strip(f)).collector, f).toBe(want);
});
