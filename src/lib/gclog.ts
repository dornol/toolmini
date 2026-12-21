/**
 * Java GC 로그 해석: JDK 9+ 통합 로깅(-Xlog:gc*)과 JDK 8(-XX:+PrintGCDetails, -verbose:gc).
 * G1·Parallel·Serial·CMS·ZGC(세대 포함)·Shenandoah. 실제 JDK 8·17·21·25 로그로 만든 규칙이다.
 */
import { maxOf, minOf } from "./utils";

export type PauseKind = "young" | "mixed" | "full" | "remark" | "other";
export type Pause = {
  /** 시작부터 초 */
  t: number;
  id?: number;
  name: string;
  cause?: string;
  kind: PauseKind;
  ms: number;
  /** MB */
  before?: number;
  after?: number;
  cap?: number;
  flags: string[];
};
/** 힙 사용량 점: 매 GC 의 전·후 */
export type HeapPoint = {
  t: number;
  before: number;
  after: number;
  cap?: number;
  kind: PauseKind | "cycle";
  seg?: number;
};
export type Stall = { t: number; thread: string; ms: number };

export type GcLog = {
  format: "unified" | "jdk8";
  collector: string;
  version?: string;
  heapMaxMB?: number;
  regionSize?: string;
  cpus?: string;
  pauses: Pause[];
  heap: HeapPoint[];
  /** ZGC Allocation Stall: 애플리케이션 스레드가 GC 를 기다린 시간 */
  stalls: Stall[];
  /** 세이프포인트 전체 멈춘 시간 (ms), 로그에 있을 때만 */
  stoppedMs?: number;
  startS: number;
  endS: number;
  oom: number;
  concurrentCycles: number;
  cpu?: { user: number; sys: number; real: number };
  metaspaceMaxMB?: number;
  /** 시간이 거꾸로 간 곳 수: 회전 파일을 순서 없이 붙였거나(cat gc.log*) 다른 실행이 섞임. 구간마다 앞 구간 끝에 이어 붙였다 */
  timeBreaks: number;
  /** 로그에 든 JVM 시작 수 (통합 로깅의 "Version:" 줄, JDK 8 은 알 수 없음) */
  starts: number;
  /** 처음 본 GC 번호: 0 보다 크면 JVM 시작부터의 로그가 아니다 (회전된 뒤쪽 파일) */
  firstId?: number;
  unparsed: number;
  lines: number;
};

export class GcLogError extends Error {}

/**
 * 로그 시각 → 이어 붙인 시각. 시간이 거꾸로 가면(회전 파일을 순서 없이 붙임, 재시작) 새 구간으로 보고 앞 구간 끝에 붙인다.
 * 그래야 처리량·할당 속도·Young 간격이 구간 길이의 합으로 계산된다. 같은 실행 안에서 줄 순서가 조금 엇갈리는 것(수 ms)은 무시한다.
 */
/** 힙 점마다 구간 번호 (breaks: 새 구간이 시작될 때의 log.heap 길이) */
function markSegs(heap: HeapPoint[], breaks: number[]) {
  if (!breaks.length) return;
  let seg = 0;
  heap.forEach((h, i) => {
    while (seg < breaks.length && i >= breaks[seg]) seg++;
    h.seg = seg;
  });
}

class Clock {
  seg = 0;
  private offset = 0;
  private last = -Infinity;
  /** 방금 at() 에서 새 구간이 시작됐는지 */
  broke = false;
  at(raw: number): number {
    this.broke = false;
    if (raw < this.last - this.offset - 0.05) {
      this.offset = this.last - raw;
      this.seg++;
      this.broke = true;
    }
    const t = raw + this.offset;
    this.last = Math.max(this.last, t);
    return t;
  }
}

// ── 단위 ──

/** "23M", "31744K", "1.5G", "24576.0K", "0.0B" → MB */
export function toMB(s: string): number {
  const m = /^([\d.]+)\s*([BKMGT]?)B?$/i.exec(s.trim());
  if (!m) return NaN;
  const v = parseFloat(m[1]);
  switch (m[2].toUpperCase()) {
    case "B":
      return v / 1048576;
    case "K":
      return v / 1024;
    case "G":
      return v * 1024;
    case "T":
      return v * 1048576;
    case "M":
      return v;
    default:
      // 단위가 없으면 바이트 (JDK 8 일부)
      return v / 1048576;
  }
}
function toMs(v: string, unit: string): number {
  const n = parseFloat(v);
  return unit === "s"
    ? n * 1000
    : unit === "us" || unit === "µs"
      ? n / 1000
      : unit === "ns"
        ? n / 1e6
        : n;
}

function kindOf(name: string): PauseKind {
  if (/Full|Degenerated/i.test(name)) return "full";
  if (/Mixed/i.test(name)) return "mixed";
  if (/Young|Minor/i.test(name)) return "young";
  if (/Remark|Final Mark|Mark End/i.test(name)) return "remark";
  return "other";
}

// ── 통합 로깅 (JDK 9+) ──

const DECO_RE = /^((?:\[[^\]]*\])+)\s?(.*)$/;
const ISO_RE =
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;

type Deco = { up?: number; wall?: number; tags: string; level?: string };

function decorations(head: string): Deco {
  const d: Deco = { tags: "" };
  for (const raw of head.slice(1, -1).split("][")) {
    const b = raw.trim();
    let m: RegExpExecArray | null;
    if ((m = /^([\d.]+)(s|ms|ns)$/.exec(b))) {
      const v = parseFloat(m[1]);
      // uptimemillis·timemillis 는 둘 다 ms: 큰 값(에폭)은 벽시계로
      const s = m[2] === "s" ? v : m[2] === "ms" ? v / 1000 : v / 1e9;
      if (s > 1e8) d.wall = s;
      else d.up = s;
    } else if (ISO_RE.test(b))
      d.wall = Date.parse(b.replace(/([+-]\d\d)(\d\d)$/, "$1:$2")) / 1000;
    else if (/^(trace|debug|info|warning|error)$/.test(b)) d.level = b;
    else if (/^[a-z][a-z0-9_,]*$/i.test(b) && !/^\d/.test(b)) d.tags = b;
  }
  return d;
}

const RE = {
  pauseHeap:
    /GC\((\d+)\) (?:([A-Za-z]): )?(Pause .*?) (\d[\d.]*[KMGB])->(\d[\d.]*[KMGB])\((\d[\d.]*[KMGB])\) ([\d.]+)(ms|s|us|ns)\s*$/,
  pauseOnly:
    /GC\((\d+)\) (?:([A-Za-z]): )?(Pause [^\d]*?) ([\d.]+)(ms|s|us|ns)\s*$/,
  zgc: /GC\((\d+)\) (Garbage Collection|Minor Collection|Major Collection) \(([^)]+)\) (\d[\d.]*[KMG])\((\d+)%\)->(\d[\d.]*[KMG])\((\d+)%\)/,
  stall:
    /(?:GC\(\d+\) (?:\w: )?)?(Allocation|Relocation) Stall \(([^)]+)\) ([\d.]+)(ms|s|us)/,
  cpu: /GC\((\d+)\) User=([\d.]+)s Sys=([\d.]+)s Real=([\d.]+)s/,
  safepoint: /Safepoint "([^"]+)".*?Total: (\d+) ns/,
  concurrent:
    /GC\((\d+)\) Concurrent (?:Mark Cycle|marking|Cycle|Mark) [\d.]+(?:ms|s)/,
  metaspace: /GC\((\d+)\) Metaspace: (\d+[KMG])(?:\(\d+[KMG]\))?->(\d+[KMG])/,
  toSpace: /GC\((\d+)\) To-space exhausted/,
  humongous: /GC\((\d+)\) Humongous regions: (\d+)->(\d+)/,
  cycleHeap:
    /GC\((\d+)\) (?!Pause)[A-Z][\w ]*?(?: \([^)]*\))* (\d[\d.]*[KMGB])->(\d[\d.]*[KMGB])\((\d[\d.]*[KMGB])\) [\d.]+(?:ms|s)\s*$/,
};

function parseUnified(lines: string[]): GcLog {
  const log: GcLog = {
    format: "unified",
    collector: "?",
    pauses: [],
    heap: [],
    stalls: [],
    startS: Infinity,
    endS: 0,
    oom: 0,
    concurrentCycles: 0,
    unparsed: 0,
    lines: lines.length,
    timeBreaks: 0,
    starts: 0,
  };
  let firstWall: number | undefined;
  const clock = new Clock();
  const heapBreaks: number[] = [];
  const byId = new Map<number, Pause>();
  const flagsById = new Map<number, string[]>();
  // GC 번호는 실행마다 0 부터: 구간이 바뀌면 번호로 붙이던 정보를 정리한다
  let segFrom = 0;
  const flush = () => {
    // 휴몽거스 정보는 멈춤 줄보다 먼저 나온다: 멈춤에 붙인다
    for (const p of log.pauses.slice(segFrom))
      if (p.id !== undefined)
        for (const f of flagsById.get(p.id) ?? [])
          if (!p.flags.includes(f)) p.flags.push(f);
    byId.clear();
    flagsById.clear();
    segFrom = log.pauses.length;
  };
  let stopped = 0,
    hasSafepoint = false;
  const cpu = { user: 0, sys: 0, real: 0 };
  let hasCpu = false;
  let x0: RegExpExecArray | null;
  for (const line of lines) {
    const m = DECO_RE.exec(line);
    if (!m) {
      if (line.trim()) log.unparsed++;
      continue;
    }
    const d = decorations(m[1]);
    const msg = m[2];
    let t: number | undefined = d.up;
    if (t === undefined && d.wall !== undefined) {
      firstWall ??= d.wall;
      t = d.wall - firstWall;
    }
    if (t !== undefined) {
      t = clock.at(t);
      if (clock.broke) {
        log.timeBreaks++;
        heapBreaks.push(log.heap.length);
        flush();
      }
      log.startS = Math.min(log.startS, t);
      log.endS = Math.max(log.endS, t);
    }
    const tt = t ?? 0;
    const tags = d.tags;
    if (log.firstId === undefined && (x0 = /^GC\((\d+)\)/.exec(msg)))
      log.firstId = Number(x0[1]);
    let x: RegExpExecArray | null;
    if (tags === "gc,init" || tags === "gc") {
      if ((x = /^Using (.+)$/.exec(msg)))
        log.collector = x[1].replace(/^The /, "");
      else if ((x = /^Version: (\S+)/.exec(msg))) {
        log.version = x[1];
        log.starts++;
      } else if ((x = /^(?:Heap )?Max Capacity: (\S+)/.exec(msg)))
        log.heapMaxMB = toMB(x[1]);
      else if ((x = /^Heap Region Size: (\S+)/.exec(msg)))
        log.regionSize = x[1];
      else if ((x = /^CPUs: (\d+) total/.exec(msg))) log.cpus = x[1];
    }
    if ((x = RE.pauseHeap.exec(msg))) {
      const id = Number(x[1]);
      const { name, cause, flags } = splitName(x[3]);
      const p: Pause = {
        t: tt,
        id,
        name: (x[2] ? `${x[2]}: ` : "") + name,
        cause,
        kind: kindOf(name),
        ms: toMs(x[7], x[8]),
        before: toMB(x[4]),
        after: toMB(x[5]),
        cap: toMB(x[6]),
        flags: [...flags, ...(flagsById.get(id) ?? [])],
      };
      log.pauses.push(p);
      byId.set(id, p);
      log.heap.push({
        t: tt,
        before: p.before!,
        after: p.after!,
        cap: p.cap,
        kind: p.kind,
      });
      continue;
    }
    if ((x = RE.pauseOnly.exec(msg))) {
      const id = Number(x[1]);
      const { name, cause, flags } = splitName(x[3]);
      const p: Pause = {
        t: tt,
        id,
        name: (x[2] ? `${x[2]}: ` : "") + name,
        cause,
        kind: kindOf(name),
        ms: toMs(x[4], x[5]),
        flags,
      };
      log.pauses.push(p);
      continue;
    }
    if ((x = RE.zgc.exec(msg))) {
      const before = toMB(x[4]),
        after = toMB(x[6]);
      const pct = Number(x[5]);
      const cap = log.heapMaxMB ?? (pct ? (before * 100) / pct : undefined);
      log.heap.push({ t: tt, before, after, cap, kind: "cycle" });
      log.concurrentCycles++;
      // 같은 GC 의 멈춤에 원인을 붙인다
      for (const p of log.pauses)
        if (p.id === Number(x[1]) && !p.cause) p.cause = x[3];
      continue;
    }
    if ((x = RE.cycleHeap.exec(msg)) && tags === "gc") {
      log.heap.push({
        t: tt,
        before: toMB(x[2]),
        after: toMB(x[3]),
        cap: toMB(x[4]),
        kind: "cycle",
      });
      continue;
    }
    if ((x = RE.stall.exec(msg))) {
      log.stalls.push({
        t: tt,
        thread: `${x[1]} Stall · ${x[2]}`,
        ms: toMs(x[3], x[4]),
      });
      continue;
    }
    if (/Out Of Memory/.test(msg)) {
      log.oom++;
      continue;
    }
    if ((x = RE.cpu.exec(msg))) {
      hasCpu = true;
      cpu.user += parseFloat(x[2]);
      cpu.sys += parseFloat(x[3]);
      cpu.real += parseFloat(x[4]);
      continue;
    }
    if ((x = RE.safepoint.exec(msg))) {
      hasSafepoint = true;
      stopped += Number(x[2]) / 1e6;
      continue;
    }
    if ((x = RE.toSpace.exec(msg))) {
      const id = Number(x[1]);
      flagsById.set(id, [...(flagsById.get(id) ?? []), "to-space exhausted"]);
      byId.get(id)?.flags.push("to-space exhausted");
      continue;
    }
    if ((x = RE.metaspace.exec(msg))) {
      log.metaspaceMaxMB = Math.max(
        log.metaspaceMaxMB ?? 0,
        toMB(x[2]),
        toMB(x[3]),
      );
      continue;
    }
    if ((x = RE.humongous.exec(msg))) {
      if (Number(x[2]) > 0) {
        const id = Number(x[1]);
        flagsById.set(id, [...(flagsById.get(id) ?? []), `humongous ${x[2]}`]);
      }
      continue;
    }
    if (
      tags === "gc" &&
      RE.concurrent.test(msg) &&
      !/Shenandoah/.test(log.collector)
    )
      log.concurrentCycles++;
    if (tags === "gc" && /Concurrent reset/.test(msg)) log.concurrentCycles++;
  }
  flush();
  markSegs(log.heap, heapBreaks);
  if (hasSafepoint) log.stoppedMs = stopped;
  if (hasCpu) log.cpu = cpu;
  return log;
}

/** "Pause Young (Normal) (G1 Evacuation Pause) (Evacuation Failure)" → 이름·원인·표시 */
function splitName(s: string): {
  name: string;
  cause?: string;
  flags: string[];
} {
  const parts = [...s.matchAll(/\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)].map(
    (m) => m[1],
  );
  const head = s.replace(/\s*\(.*$/, "");
  const flags: string[] = [];
  const rest: string[] = [];
  for (const p of parts) {
    if (/Evacuation Failure|to-space/i.test(p))
      flags.push(p.startsWith("Evacuation") ? p : "to-space exhausted");
    else rest.push(p);
  }
  // 첫 괄호는 종류(Normal·Concurrent Start·Mixed)일 수도, 원인일 수도
  const typeWords =
    /^(Normal|Concurrent Start|Prepare Mixed|Mixed|young|mixed|initial-mark|Major|unload classes|Outside of Cycle)$/;
  const typePart = rest.filter((p) => typeWords.test(p));
  const causePart = rest.filter((p) => !typeWords.test(p));
  const name = [head, ...typePart.map((p) => `(${p})`)].join(" ");
  return { name, cause: causePart[0], flags };
}

// ── JDK 8 ──

const J8_TS = /^(?:(\d{4}-\d\d-\d\dT[\d:.]+[+-]\d{4}): )?(?:([\d.]+): )?\[/;
const J8_HEAP =
  /(\d[\d.]*[KMGB]?)->(\d[\d.]*[KMGB]?)\((\d[\d.]*[KMGB]?)\)(?:, \[(?:Metaspace|CMS Perm|PSPermGen|Perm)[^\]]*\])?, (\d+\.\d+) secs\]/g;
const J8_SECS = /(?<![=\d.])(\d+\.\d+) secs\]/g;

function parseJdk8(lines: string[]): GcLog {
  const log: GcLog = {
    format: "jdk8",
    collector: "?",
    pauses: [],
    heap: [],
    stalls: [],
    startS: Infinity,
    endS: 0,
    oom: 0,
    concurrentCycles: 0,
    unparsed: 0,
    lines: lines.length,
    timeBreaks: 0,
    starts: 0,
  };
  let firstWall: number | undefined;
  const clock = new Clock();
  const heapBreaks: number[] = [];
  let stopped = 0,
    hasStopped = false;
  let last: Pause | undefined;
  const cpu = { user: 0, sys: 0, real: 0 };
  let hasCpu = false;
  const CONCURRENT =
    /(?<=.)(?:\d{4}-\d\d-\d\dT[\d:.]+[+-]\d{4}: )?(?:[\d.]+: )?\[(?:GC concurrent|CMS-concurrent)[^\]]*\](?: \[Times:[^\]]*\])?/g;
  // 한 GC 기록이 끝났는지: 끼어든 동시 단계·Times 를 빼고 대괄호 짝이 맞는지
  const complete = (l: string) => {
    const b = l.replace(CONCURRENT, "").replace(/\[Times:[^\]]*\]/g, "");
    return (b.match(/\[/g)?.length ?? 0) <= (b.match(/\]/g)?.length ?? 0);
  };
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    // 동시 단계 출력이 끼어들어 한 GC 가 두 줄로 나뉜 경우: 시각 없이 시작하는 다음 줄을 붙인다
    // (G1: "-- 121M->119M(128M), 0.0018 secs]", CMS: " (concurrent mode failure): ...")
    if (
      J8_TS.test(line) &&
      /^[^[]*\[(?:Full GC|GC)/.test(line) &&
      !/^[^[]*\[(?:GC concurrent|CMS-concurrent)/.test(line) &&
      !complete(line) &&
      i + 1 < lines.length &&
      !J8_TS.test(lines[i + 1]) &&
      !/^\s+\[/.test(lines[i + 1])
    )
      line = line + lines[++i];
    let x: RegExpExecArray | null;
    if (
      (x = /^OpenJDK|^Java HotSpot/.exec(line)) &&
      /JRE \(([^)]+)\)/.test(line)
    ) {
      log.version = /JRE \(([^)]+)\)/.exec(line)![1];
      continue;
    }
    if (line.startsWith("CommandLine flags:")) {
      if ((x = /-XX:MaxHeapSize=(\d+)/.exec(line)))
        log.heapMaxMB = Number(x[1]) / 1048576;
      log.collector = /UseG1GC/.test(line)
        ? "G1"
        : /UseConcMarkSweepGC/.test(line)
          ? "CMS"
          : /UseSerialGC/.test(line)
            ? "Serial"
            : /UseParallelGC|UseParallelOldGC/.test(line)
              ? "Parallel"
              : log.collector;
      continue;
    }
    if (
      (x =
        /Total time for which application threads were stopped: ([\d.]+) seconds/.exec(
          line,
        ))
    ) {
      hasStopped = true;
      stopped += parseFloat(x[1]) * 1000;
      continue;
    }
    // 회전(-XX:+UseGCLogFileRotation) 안내 줄: "2026-12-21 02:34:13 GC log file created /o/gc.log.1", "… has reached the maximum size. Saved as …"
    if (
      /^(?:\d{4}-\d\d-\d\d \d\d:\d\d:\d\d )?GC log file (?:created|has reached the maximum size|is too small)/.test(
        line,
      )
    )
      continue;
    const ts = J8_TS.exec(line);
    // G1 상세: 다음 줄들에 힙 정보
    if (!ts) {
      if (
        last &&
        (x =
          /Heap: (\d[\d.]*[KMGB])\((\d[\d.]*[KMGB])\)->(\d[\d.]*[KMGB])\((\d[\d.]*[KMGB])\)/.exec(
            line,
          ))
      ) {
        const had = last.before !== undefined;
        last.before = toMB(x[1]);
        last.after = toMB(x[3]);
        last.cap = toMB(x[4]);
        if (!had)
          log.heap.push({
            t: last.t,
            before: last.before,
            after: last.after,
            cap: last.cap,
            kind: last.kind,
          });
      } else if (
        (x = /\[Times: user=([\d.]+) sys=([\d.]+), real=([\d.]+) secs\]/.exec(
          line,
        ))
      ) {
        hasCpu = true;
        cpu.user += parseFloat(x[1]);
        cpu.sys += parseFloat(x[2]);
        cpu.real += parseFloat(x[3]);
      } else if (/to-space exhausted/.test(line) && last)
        last.flags.push("to-space exhausted");
      else if (
        line.trim() &&
        !/^\s+\[/.test(line) &&
        !/^(Memory|Heap|\s)/.test(line)
      )
        log.unparsed++;
      continue;
    }
    let t = ts[2] !== undefined ? parseFloat(ts[2]) : undefined;
    if (t === undefined && ts[1]) {
      const w = Date.parse(ts[1].replace(/([+-]\d\d)(\d\d)$/, "$1:$2")) / 1000;
      firstWall ??= w;
      t = w - firstWall;
    }
    const tt = clock.at(t ?? 0);
    if (clock.broke) {
      log.timeBreaks++;
      heapBreaks.push(log.heap.length);
    }
    log.startS = Math.min(log.startS, tt);
    log.endS = Math.max(log.endS, tt);
    // 동시 단계 출력이 줄 가운데 끼어들면 그 조각만 뺀다 (G1 은 나머지가 다음 줄에, CMS 는 같은 줄에 이어진다)
    const body = line.slice(ts[0].length - 1).replace(CONCURRENT, "");
    if (
      (x = /\[Times: user=([\d.]+) sys=([\d.]+), real=([\d.]+) secs\]/.exec(
        body,
      ))
    ) {
      hasCpu = true;
      cpu.user += parseFloat(x[1]);
      cpu.sys += parseFloat(x[2]);
      cpu.real += parseFloat(x[3]);
    }
    // 동시 단계 (멈춤 아님)
    if (/^\[(CMS-concurrent|GC concurrent)/.test(body)) {
      if (/CMS-concurrent-mark-start|GC concurrent-mark-start/.test(body))
        log.concurrentCycles++;
      continue;
    }
    const head = /^\[(Full GC|GC)\s*(.*?)(?:,|\s\[|\s\d|--|$)/.exec(body);
    if (!head) {
      log.unparsed++;
      continue;
    }
    const isFull = head[1] === "Full GC";
    // 이름·원인
    const parens = [...body.slice(0, 200).matchAll(/\(((?:[^()]|\(\))+)\)/g)]
      .map((m) => m[1])
      .filter((p) => !/^\d/.test(p));
    let name: string;
    let cause: string | undefined;
    if (/^\[GC pause/.test(body)) {
      cause = parens[0];
      const type = parens.find((p) => /^(young|mixed)$/.test(p)) ?? "young";
      name = `Pause ${type === "mixed" ? "Mixed" : "Young"}${parens.includes("initial-mark") ? " (initial-mark)" : ""}`;
    } else if (/^\[GC remark/.test(body)) name = "Pause Remark";
    else if (/^\[GC cleanup/.test(body)) name = "Pause Cleanup";
    else if (/CMS Initial Mark/.test(body)) {
      name = "Pause Initial Mark (CMS)";
      cause = undefined;
    } else if (/CMS Final Remark/.test(body)) name = "Pause Remark (CMS)";
    else {
      cause = parens[0];
      name = isFull ? "Pause Full" : "Pause Young";
    }
    const flags: string[] = [];
    // "--" 는 G1 에선 to-space exhausted, Parallel·Serial 에선 승격 실패
    if (
      /to-space exhausted/.test(body) ||
      (/\)\s?--|^\[GC[^[]*--/.test(body) && log.collector === "G1")
    )
      flags.push("to-space exhausted");
    else if (/\)\s?--/.test(body)) flags.push("promotion failed");
    if (/promotion failed/.test(body)) flags.push("promotion failed");
    if (/concurrent mode failure/.test(body))
      flags.push("concurrent mode failure");
    if (/Humongous/.test(cause ?? "")) flags.push("humongous");
    // 길이: 마지막 "n secs]" (Times 제외)
    const secs = [...body.replace(/\[Times:.*$/, "").matchAll(J8_SECS)];
    const ms = secs.length ? parseFloat(secs[secs.length - 1][1]) * 1000 : NaN;
    const heaps = [...body.matchAll(J8_HEAP)];
    const p: Pause = {
      t: tt,
      name,
      cause,
      kind: isFull ? "full" : kindOf(name),
      ms,
      flags,
    };
    if (heaps.length) {
      const h = heaps[heaps.length - 1];
      p.before = toMB(h[1]);
      p.after = toMB(h[2]);
      p.cap = toMB(h[3]);
    }
    if (!Number.isFinite(p.ms)) {
      log.unparsed++;
      continue;
    }
    log.pauses.push(p);
    last = p;
    if (p.before !== undefined)
      log.heap.push({
        t: tt,
        before: p.before,
        after: p.after!,
        cap: p.cap,
        kind: p.kind,
      });
  }
  if (hasStopped) log.stoppedMs = stopped;
  if (hasCpu) log.cpu = cpu;
  markSegs(log.heap, heapBreaks);
  return log;
}

export function parseGcLog(text: string): GcLog {
  const lines = text.replace(/\r/g, "").split("\n");
  const sample = lines.slice(0, 400).join("\n");
  const unified =
    /^\[[^\]]*\](?:\[[^\]]*\])*\s?(?:GC\(\d+\)|Using |Version:|CPUs:|Heap |Pause )/m.test(
      sample,
    ) || /\]\[gc[,\]\s]/.test(sample);
  const jdk8 = /\[(?:Full GC|GC)[ (]|\[GC pause/.test(sample);
  if (!unified && !jdk8)
    throw new GcLogError(
      "GC 로그 형식을 알아보지 못했습니다. -Xlog:gc* (JDK 9+) 또는 -XX:+PrintGCDetails (JDK 8) 로 남긴 로그를 넣으세요.",
    );
  const log = unified ? parseUnified(lines) : parseJdk8(lines);
  if (!log.pauses.length && !log.heap.length)
    throw new GcLogError(
      "GC 기록이 없습니다. 로그가 너무 짧거나 gc 태그가 빠졌을 수 있습니다 (-Xlog:gc 또는 -Xlog:gc*).",
    );
  if (!Number.isFinite(log.startS)) log.startS = 0;
  // 시작 정보가 없는 로그(회전된 뒤쪽 파일·앞을 잘라 붙인 것)는 멈춤 이름·힙 줄로 컬렉터를 짐작한다
  if (log.collector === "?") log.collector = guessCollector(log, text);
  // gc+init 이 없는 로그(-Xlog:gc 만)는 GC 기록의 최대 용량으로 대신한다
  if (!log.heapMaxMB) {
    const caps = log.heap.map((h) => h.cap ?? 0).filter((c) => c > 0);
    if (caps.length) log.heapMaxMB = maxOf(caps);
  }
  return log;
}

function guessCollector(log: GcLog, text: string): string {
  if (
    log.pauses.some(
      (p) =>
        /G1/.test(p.cause ?? "") || /^Pause (Remark|Cleanup)$/.test(p.name),
    ) ||
    /\bG1 (Evacuation|Humongous|Compaction|Preventive)|garbage-first heap|\[GC pause \(/.test(
      text,
    )
  )
    return "G1";
  if (
    /\]\[gc[^\]]*\] GC\(\d+\) (?:[YO]: )?Pause Mark Start|Allocation Stall|ZHeap|\bZ (?:Garbage|Heap)/.test(
      text,
    )
  )
    return "Z Garbage Collector";
  if (
    /Pause (?:Init|Final) (?:Mark|Update Refs)|Pause Degenerated|Shenandoah/.test(
      text,
    )
  )
    return "Shenandoah";
  if (/PSYoungGen|ParOldGen|PSOldGen/.test(text)) return "Parallel";
  if (/\bDefNew\b|\bTenured\b/.test(text)) return "Serial";
  if (/CMS|ParNew/.test(text)) return "CMS";
  return "?";
}

// ── 분석 ──

export type Stats = {
  count: number;
  total: number;
  max: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
};
export function stats(ms: number[]): Stats {
  if (!ms.length)
    return { count: 0, total: 0, max: 0, mean: 0, p50: 0, p95: 0, p99: 0 };
  const s = [...ms].sort((a, b) => a - b);
  const q = (p: number) =>
    s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
  const total = s.reduce((a, b) => a + b, 0);
  return {
    count: s.length,
    total,
    max: s[s.length - 1],
    mean: total / s.length,
    p50: q(50),
    p95: q(95),
    p99: q(99),
  };
}

export type Group = {
  key: string;
  name: string;
  cause?: string;
  kind: PauseKind;
  stats: Stats;
};
export function groups(log: GcLog): Group[] {
  const by = new Map<string, Pause[]>();
  for (const p of log.pauses) {
    const k = `${p.name}|${p.cause ?? ""}`;
    by.set(k, [...(by.get(k) ?? []), p]);
  }
  return [...by.entries()]
    .map(([key, ps]) => ({
      key,
      name: ps[0].name,
      cause: ps[0].cause,
      kind: ps[0].kind,
      stats: stats(ps.map((p) => p.ms)),
    }))
    .sort((a, b) => b.stats.total - a.stats.total);
}

export type Summary = {
  durationS: number;
  pause: Stats;
  /** 앱이 GC 로 멈추지 않은 비율 % */
  throughput: number;
  /** MB/s */
  allocRate?: number;
  fullCount: number;
  youngIntervalS?: number;
  /** 구간별 GC 직후 힙 최솟값 (라이브 데이터 추정) */
  liveTrend: { t: number; mb: number }[];
  stallTotalMs: number;
};

export function summarize(log: GcLog): Summary {
  const durationS = Math.max(0.001, log.endS - log.startS);
  const pause = stats(log.pauses.map((p) => p.ms));
  let alloc = 0;
  // 구간(회전 파일 순서가 섞인 곳·재시작)을 넘는 두 점 사이는 할당으로 세지 않는다
  for (let i = 1; i < log.heap.length; i++)
    if ((log.heap[i].seg ?? 0) === (log.heap[i - 1].seg ?? 0))
      alloc += Math.max(0, log.heap[i].before - log.heap[i - 1].after);
  // 구간마다 (끝 - 처음) 의 합
  let span = 0;
  for (let i = 1; i < log.heap.length; i++)
    if ((log.heap[i].seg ?? 0) === (log.heap[i - 1].seg ?? 0))
      span += log.heap[i].t - log.heap[i - 1].t;
  const young = log.pauses.filter((p) => p.kind === "young");
  const youngIntervalS =
    young.length > 1
      ? (young[young.length - 1].t - young[0].t) / (young.length - 1)
      : undefined;
  // 시간을 10 구간으로 나눠 GC 직후 힙의 최솟값: 계속 오르면 누수 의심
  const liveTrend: Summary["liveTrend"] = [];
  if (log.heap.length >= 10) {
    const t0 = log.heap[0].t,
      t1 = log.heap[log.heap.length - 1].t;
    for (let b = 0; b < 10; b++) {
      const lo = t0 + ((t1 - t0) * b) / 10,
        hi = t0 + ((t1 - t0) * (b + 1)) / 10;
      const pts = log.heap.filter(
        (h) => h.t >= lo && (b === 9 ? h.t <= hi : h.t < hi),
      );
      if (pts.length)
        liveTrend.push({
          t: (lo + hi) / 2,
          mb: minOf(pts.map((h) => h.after)),
        });
    }
  }
  return {
    durationS,
    pause,
    throughput: Math.max(0, 100 - (pause.total / (durationS * 1000)) * 100),
    allocRate: span > 0 ? alloc / span : undefined,
    fullCount: log.pauses.filter((p) => p.kind === "full").length,
    youngIntervalS,
    liveTrend,
    stallTotalMs: log.stalls.reduce((a, s) => a + s.ms, 0),
  };
}

export type Hint = {
  level: "error" | "warning" | "info";
  title: string;
  body: string;
};

const fmt = (n: number, d = 1) =>
  n.toLocaleString("ko-KR", { maximumFractionDigits: d });

export function hints(log: GcLog, s: Summary): Hint[] {
  const out: Hint[] = [];
  const is = (re: RegExp) => re.test(log.collector);
  const count = (f: (p: Pause) => boolean) => log.pauses.filter(f).length;
  const causeCount = (re: RegExp) =>
    count((p) => re.test(p.cause ?? "") || re.test(p.name));
  if (log.starts > 1)
    out.push({
      level: "warning",
      title: `JVM 실행 ${log.starts}번이 섞여 있음`,
      body: `시작 정보(Version)가 ${log.starts}번 나옵니다. 회전 파일(gc.log.0, .1 …)에는 앞선 실행이 남아 있을 수 있습니다. 시간이 거꾸로 가는 곳마다 앞 구간 끝에 이어 붙여 계산했지만, 실행마다 따로 넣는 편이 정확합니다.`,
    });
  else if (log.timeBreaks)
    out.push({
      level: "warning",
      title: `시간이 거꾸로 가는 곳 ${log.timeBreaks}군데`,
      body: "회전된 파일을 순서 없이 붙였거나(cat gc.log* 는 gc.log 가 맨 앞) 다른 실행이 섞였습니다. 구간마다 앞 구간 끝에 이어 붙여 처리량·할당 속도를 계산했습니다. 그래프 순서를 맞추려면 오래된 파일부터 붙이세요 (JDK 9+: 번호 순서가 돌아가므로 파일 수정 시각 순, ls -tr; JDK 8: .0 .1 … 마지막에 .current).",
    });
  if (log.firstId !== undefined && log.firstId > 0 && !log.version)
    out.push({
      level: "info",
      title: `JVM 시작부터의 로그가 아님 (GC(${log.firstId}) 부터)`,
      body: "회전된 뒤쪽 파일이거나 앞을 잘라 낸 로그입니다. 컬렉터·최대 힙 같은 시작 정보는 멈춤 기록으로 짐작했습니다. 그 앞 파일도 함께 넣으면 정확합니다.",
    });
  if (log.oom)
    out.push({
      level: "error",
      title: `메모리 부족 (Out Of Memory ${log.oom}번)`,
      body: "GC 를 해도 공간을 못 만들어 OutOfMemoryError 가 났습니다. 힙을 늘리거나, 힙 덤프(-XX:+HeapDumpOnOutOfMemoryError)로 무엇이 메모리를 잡고 있는지 보세요.",
    });
  const trend = s.liveTrend;
  if (log.heapMaxMB && trend.length >= 5) {
    const first = trend[0].mb,
      lastMb = trend[trend.length - 1].mb;
    const rising =
      trend.slice(1).filter((p, i) => p.mb >= trend[i].mb * 0.98).length >=
      trend.length - 2;
    if (rising && lastMb > first * 1.5 && lastMb > log.heapMaxMB * 0.5)
      out.push({
        level: "error",
        title: `GC 뒤에도 남는 메모리가 계속 늘어남 (${fmt(first)}MB → ${fmt(lastMb)}MB)`,
        body: "살아 있는 데이터가 시간에 따라 커집니다. 메모리 누수(캐시·컬렉션·리스너 해제 누락) 가능성이 큽니다. 힙 덤프 두 개를 시간 간격을 두고 떠서 늘어나는 객체를 비교하세요.",
      });
  }
  if (s.fullCount) {
    const causes = new Map<string, number>();
    for (const p of log.pauses.filter((p) => p.kind === "full"))
      causes.set(p.cause ?? p.name, (causes.get(p.cause ?? p.name) ?? 0) + 1);
    const list = [...causes.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([c, n]) => `${c} ${n}번`)
      .join(", ");
    const onlySystem = [...causes.keys()].every((c) => /System\.gc/.test(c));
    if (!onlySystem)
      out.push({
        level: s.fullCount >= 5 ? "error" : "warning",
        title: `Full GC ${fmt(s.fullCount, 0)}번 (${list})`,
        body: is(/G1|Shenandoah|Z/)
          ? "동시 GC 가 따라잡지 못해 전체 멈춤으로 떨어졌습니다. 힙에 여유가 없거나(최대 힙 늘리기), 할당 속도가 너무 빠르거나, 누수가 있습니다."
          : "오래된 영역(old)이 가득 차 전체를 멈추고 정리했습니다. 힙이 작거나 오래 사는 객체가 많습니다. GC 뒤 남는 메모리가 최대 힙에 가깝다면 힙을 늘리거나 누수를 찾으세요.",
      });
  }
  const sys = causeCount(/System\.gc/);
  if (sys)
    out.push({
      level: "info",
      title: `System.gc() 호출 ${sys}번`,
      body: "코드나 라이브러리(RMI 의 주기적 GC, DirectByteBuffer 정리 등)가 명시적으로 GC 를 불렀습니다. 불필요하면 -XX:+DisableExplicitGC, G1 에서 멈춤을 줄이려면 -XX:+ExplicitGCInvokesConcurrent.",
    });
  const evac = count((p) =>
    p.flags.some((f) => /Evacuation Failure|to-space/i.test(f)),
  );
  if (evac)
    out.push({
      level: "warning",
      title: `G1 옮길 공간 부족 (Evacuation Failure·to-space exhausted ${evac}번)`,
      body: "살아남은 객체를 옮길 빈 영역이 없어 멈춤이 길어지고 Full GC 로 이어지기 쉽습니다. 힙을 늘리거나 -XX:G1ReservePercent 를 높이고, 동시 표시를 일찍 시작(-XX:InitiatingHeapOccupancyPercent 낮추기)하세요.",
    });
  const hum = causeCount(/Humongous/);
  const humRegions = maxOf([
    0,
    ...log.pauses.flatMap((p) =>
      p.flags
        .filter((f) => f.startsWith("humongous "))
        .map((f) => Number(f.split(" ")[1])),
    ),
  ]);
  if ((hum || humRegions) && is(/G1/))
    out.push({
      level: hum ? "warning" : "info",
      title: hum
        ? `큰 객체(Humongous) 할당으로 GC ${fmt(hum, 0)}번`
        : `큰 객체(Humongous)가 영역을 최대 ${humRegions}개 차지`,
      body: `영역 크기${log.regionSize ? `(${log.regionSize})` : ""}의 절반보다 큰 배열·객체는 old 에 바로 들어가 GC 를 자주 부르고 단편화를 만듭니다. 큰 버퍼를 재사용하거나 -XX:G1HeapRegionSize 를 키우세요 (최대 32M, 2의 거듭제곱).`,
    });
  if (log.stalls.length) {
    const alloc = log.stalls.filter((x) => x.thread.startsWith("Allocation"));
    out.push({
      level: "error",
      title: `할당 대기 (Allocation Stall ${fmt(alloc.length, 0)}번, 합계 ${fmt(s.stallTotalMs)}ms)`,
      body: "ZGC 가 메모리를 제때 비우지 못해 애플리케이션 스레드가 멈춰 기다렸습니다. ZGC 에선 이것이 실제 지연입니다. 최대 힙을 늘리거나 -XX:ConcGCThreads 를 늘리세요.",
    });
  }
  const degen = count((p) => /Degenerated/.test(p.name));
  if (degen)
    out.push({
      level: "warning",
      title: `Shenandoah 성능 저하 GC (Degenerated ${degen}번)`,
      body: "동시 GC 중 공간이 모자라 멈춘 채로 GC 를 이어 갔습니다. 힙을 늘리거나 -XX:ShenandoahGCHeuristics 를 조정하세요.",
    });
  const meta = causeCount(/Metadata GC Threshold|Metaspace/);
  if (meta > 1)
    out.push({
      level: "warning",
      title: `Metaspace 때문에 GC ${meta}번`,
      body: "클래스 메타데이터 공간이 늘 때마다 GC 가 일어났습니다. 시작 때만이면 -XX:MetaspaceSize 를 키우면 되고, 계속 늘면 클래스로더 누수(재배포·동적 프록시 생성)를 의심하세요.",
    });
  const gcl = causeCount(/GCLocker/);
  if (gcl > 5)
    out.push({
      level: "info",
      title: `GCLocker 로 미뤄진 GC ${gcl}번`,
      body: "JNI 임계 구역(압축·암호화 네이티브 라이브러리 등)이 GC 를 막았습니다. 길게 잡는 네이티브 호출이 있는지 보세요.",
    });
  const cmf = count((p) => p.flags.includes("concurrent mode failure"));
  if (cmf)
    out.push({
      level: "error",
      title: `CMS 실패 (concurrent mode failure ${cmf}번)`,
      body: "CMS 가 old 를 다 비우기 전에 공간이 바닥나 단일 스레드 Full GC 로 떨어졌습니다. CMS 는 JDK 14 에서 없어졌으니 G1 으로 옮기는 것을 권합니다.",
    });
  const promo = count((p) => p.flags.includes("promotion failed"));
  if (promo)
    out.push({
      level: "warning",
      title: `승격 실패 (promotion failed ${fmt(promo, 0)}번)`,
      body: "young 에서 살아남은 객체를 old 로 옮길 자리가 없어 young GC 가 실패하고 Full GC 로 이어졌습니다. old 가 가득 찬 것이니 힙을 늘리거나 오래 사는 객체(누수)를 찾으세요.",
    });
  const target = is(/G1/) ? 200 : is(/Z|Shenandoah/) ? 10 : 1000;
  const long = log.pauses.filter((p) => p.ms > target);
  if (long.length)
    out.push({
      level: s.pause.max > 1000 ? "error" : "warning",
      title: `긴 멈춤 ${fmt(long.length, 0)}번 (최대 ${fmt(s.pause.max)}ms)`,
      body: is(/G1/)
        ? `G1 의 목표(-XX:MaxGCPauseMillis, 기본 200ms)를 넘었습니다. Full GC·Evacuation Failure 와 함께 나오면 힙 여유 부족이 원인입니다.`
        : is(/Z|Shenandoah/)
          ? "저지연 GC 인데 10ms 를 넘는 멈춤이 있습니다. 세이프포인트 지연이나 성능 저하 모드를 확인하세요."
          : "1초를 넘는 멈춤은 요청 타임아웃으로 이어지기 쉽습니다. 힙이 크다면 G1·ZGC 로 바꾸는 것을 고려하세요.",
    });
  if (s.pause.count > 20 && s.throughput < 95)
    out.push({
      level: s.throughput < 90 ? "error" : "warning",
      title: `GC 에 쓴 시간 ${fmt(100 - s.throughput)}% (처리량 ${fmt(s.throughput)}%)`,
      body: "실행 시간의 상당 부분이 GC 멈춤입니다. 보통 95% 이상이어야 합니다. 힙이 작거나 할당이 지나치게 많습니다.",
    });
  if (
    s.youngIntervalS !== undefined &&
    s.youngIntervalS < 0.1 &&
    count((p) => p.kind === "young") > 50 &&
    !log.stalls.length
  )
    out.push({
      level: "info",
      title: `Young GC 가 잦음 (평균 ${fmt(s.youngIntervalS * 1000, 0)}ms 마다)`,
      body: `할당 속도${s.allocRate ? ` ${fmt(s.allocRate)}MB/s` : ""}에 비해 young 영역이 작습니다. 힙(-Xmx)을 늘리거나 짧게 사는 객체 할당을 줄이세요.`,
    });
  if (
    log.heapMaxMB &&
    trend.length &&
    minOf(trend.map((t) => t.mb)) > log.heapMaxMB * 0.8
  )
    out.push({
      level: "warning",
      title: "GC 뒤에도 힙의 80% 이상이 차 있음",
      body: "살아 있는 데이터에 비해 힙이 작습니다. 여유가 없으면 GC 가 잦고 Full GC 로 떨어지기 쉽습니다. 최대 힙을 늘리세요.",
    });
  if (log.format === "jdk8" && log.collector === "CMS")
    out.push({
      level: "info",
      title: "CMS 는 JDK 14 에서 없어졌습니다",
      body: "JDK 11 이상으로 옮길 때는 G1(기본)을 쓰세요.",
    });
  return out;
}

/** 그래프용: 점이 많으면 구간마다 최댓값(멈춤)·최솟값/최댓값(힙)만 남긴다 */
export function downsample<T extends { t: number }>(
  pts: T[],
  buckets: number,
  pick: (group: T[]) => T[],
): T[] {
  if (pts.length <= buckets * 2) return pts;
  const t0 = pts[0].t,
    t1 = pts[pts.length - 1].t || t0 + 1;
  const out: T[] = [];
  let cur: T[] = [];
  let b = 0;
  for (const p of pts) {
    const nb = Math.min(
      buckets - 1,
      Math.floor(((p.t - t0) / (t1 - t0)) * buckets),
    );
    if (nb !== b && cur.length) {
      out.push(...pick(cur));
      cur = [];
    }
    b = nb;
    cur.push(p);
  }
  if (cur.length) out.push(...pick(cur));
  return out;
}
