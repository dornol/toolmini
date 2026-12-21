// metrics-interval 단위·Docker 시험이 함께 쓰는 검사 (make.sh 가 만든 폴더를 받는다)
import { expect } from "vitest";
import fs from "node:fs";
import { analyze } from "../../../../src/lib/metrics.ts";

// 실제 앱의 경로 → URI 템플릿
const TEMPLATE = (p) =>
  p.replace(/\?.*/, "").replace(/^\/api\/items\/\d+$/, "/api/items/{id}");

/** sent-<단계>.txt 를 { 'GET uri': { 상태: 건수 } } 로 */
export function sent(dir, phase) {
  const out = {};
  for (const line of fs
    .readFileSync(dir + `sent-${phase}.txt`, "utf8")
    .trim()
    .split("\n")) {
    const [p, code] = line.split(" ");
    const k = "GET " + TEMPLATE(p);
    (out[k] ??= {})[code] = (out[k][code] ?? 0) + 1;
  }
  return out;
}

/** analyze 결과의 앱 요청(actuator 빼고) 을 같은 모양으로 */
export function seen(r) {
  const out = {};
  for (const h of r.http)
    if (!h.uri.startsWith("/actuator"))
      out[`${h.method} ${h.uri}`] = Object.fromEntries(
        Object.entries(h.statuses).filter(([, n]) => n > 0),
      );
  return out;
}

export function checkInterval(dir) {
  const F = (f) => fs.readFileSync(dir + f, "utf8");
  const R = (a, b) => analyze(F(a), F(b));
  const bad = (r) =>
    r.findings.filter((f) => f.level === "error" || f.level === "warning");

  // 보통 요청만: 수가 맞고 경고 없음 (404 는 클라이언트 잘못이라 경고 대상 아님)
  const quiet = R("s1.prom", "s0.prom");
  expect(seen(quiet)).toEqual(sent(dir, "quiet"));
  expect(bad(quiet)).toEqual([]);
  expect(quiet.interval).toBeGreaterThan(0);

  // 오류: 5xx 수와 예외 이름
  const err = R("s2.prom", "s1.prom");
  expect(seen(err)).toEqual(sent(dir, "errors"));
  const row = (r, uri) => r.http.find((h) => h.uri === uri);
  expect(row(err, "/api/items/boom")).toMatchObject({
    count: 12,
    errors5xx: 12,
    exceptions: { IllegalStateException: 12 },
  });
  expect(row(err, "/api/orders/coupon")).toMatchObject({
    count: 8,
    errors5xx: 8,
    exceptions: { NullPointerException: 8 },
  });
  expect(bad(err).map((f) => f.msg)).toEqual([
    expect.stringMatching(/^GET \/api\/items\/boom: 5xx 12건 \/ 12건/),
    expect.stringMatching(/^GET \/api\/orders\/coupon: 5xx 8건 \/ 8건/),
  ]);

  // 부하 도중: 풀 고갈·Tomcat 포화 (스냅숏 값 그대로)
  const busy = R("busy.prom", "s2.prom");
  expect(busy.pools[0]).toMatchObject({ active: 3, max: 3, pending: 7 });
  expect(busy.tomcat).toMatchObject({ busy: 20, max: 20 });
  expect(
    busy.findings.filter((f) => f.level === "error").map((f) => f.area),
  ).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/풀/),
      expect.stringMatching(/Tomcat/),
    ]),
  );

  // 부하 뒤: 풀 시간 초과 수 = curl 이 받은 report 500 수, 요청 수·상태가 맞음
  const load = R("s3.prom", "s2.prom");
  const want = sent(dir, "load");
  expect(seen(load)).toEqual(want);
  const timeouts = want["GET /api/orders/report"]["500"];
  expect(timeouts).toBeGreaterThan(0);
  expect(load.pools[0].timeouts).toBe(timeouts);
  expect(row(load, "/api/orders/report")).toMatchObject({
    count: 10,
    errors5xx: timeouts,
    exceptions: { CannotCreateTransactionException: timeouts },
  });
  expect(
    load.findings.some(
      (f) =>
        f.level === "error" &&
        new RegExp(`시간 초과 ${timeouts}건`).test(f.msg),
    ),
  ).toBe(true);
  // 느린 요청 평균은 실제 sleep(2.5초) 근처, p99 는 히스토그램 버킷 안 보간이라 버킷 위 끝(2.86초)을 넘지 않는다
  const slow = row(load, "/api/items/slow");
  expect(slow.sumSec / slow.count).toBeGreaterThan(2.5);
  expect(slow.sumSec / slow.count).toBeLessThan(2.7);
  expect(slow.p99).toBeLessThanOrEqual(2.8634);

  // 재시작: 경고하고 지금 스냅숏의 누적값을 그대로
  const restart = R("s4.prom", "s3.prom");
  expect(
    restart.findings.some((f) => f.area === "비교" && /재시작/.test(f.msg)),
  ).toBe(true);
  expect(seen(restart)).toEqual(sent(dir, "restart"));
  expect(restart.interval).toBeUndefined();
}
