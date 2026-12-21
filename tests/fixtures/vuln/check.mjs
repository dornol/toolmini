// make-browser.sh 결과(browser-<브라우저>.json) 판정 (단위 시험·Docker 시험이 함께 쓴다)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

export const BROWSERS = ["chromium", "firefox", "webkit"];
const API_HOSTS = ["api.first.org", "api.osv.dev", "endoflife.date", "raw.githubusercontent.com"];

/**
 * fake(합성 자료·고정 시각): 세 브라우저의 화면 글이 같고, 기대한 결과 (단위 시험의 계산과 같은 것)
 * live(실제 API): 세 브라우저 모두 CORS 가 통해 OSV·KEV·EPSS·endoflife.date 를 받아 알림 없이 결과를 낸다.
 * 자료는 날마다 바뀌므로 수는 넉넉하게 (Tomcat 9.0.80 은 2026-12 에 75건, KEV 3건)
 */
export function checkBrowsers(dir) {
  const R = Object.fromEntries(BROWSERS.map((b) => [b, JSON.parse(fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"))]));
  for (const b of BROWSERS) assert.deepEqual(R[b].fake, R.chromium.fake, `${b}: 합성 자료 결과가 Chromium 과 다르다`);
  const f = R.chromium.fake;
  assert.deepEqual(f.errors, [], "페이지 오류");
  assert.equal(f.parsed, "4개");
  assert.equal(f.inputErrors.length, 1);
  assert.match(f.inputErrors[0], /^3째 줄 foo 1\.0: 모르는 이름/);
  assert.equal(f.direct.summary, "결과: 4개 중 3개에 취약점");
  assert.deepEqual(f.direct.table.map((r) => [r[0], r[1], r[2], r[4]]), [
    ["Apache Tomcat", "9.0.80", "4", "9.0.125"],
    ["lodash (npm)", "4.17.20", "1", "4.17.21"],
    ["Apache Tomcat", "8.5.100", "1", "11.0.2 (새 계열)"],
  ]);
  assert.equal(f.direct.clean, "알려진 취약점 없음: lodash (npm) 4.17.21");
  const tc = f.direct.sections[0];
  assert.equal(tc.title, "Apache Tomcat 9.0.80");
  assert.equal(tc.advice[0], "9.0.125 로 올리세요 (9.0 계열 최신. 이 계열에서 고친 취약점 2건은 9.0.107 부터 모두 고쳐짐)");
  assert.match(tc.advice[3], /2027-03-31 에 지원이 끝납니다 \(100일 남음\)/);
  assert.deepEqual(tc.rows.map((r) => r[0].split(" ")[0]), ["CVE-2099-1001", "CVE-2099-1002", "CVE-2099-1003", "CVE-2099-1004"]);
  assert.deepEqual(tc.rows[0].slice(1, 4), ["심각 9.8 실제 공격 중 · 랜섬웨어", "9.0.99", "97%"]);
  assert.equal(tc.rows[2][2], "11.0.2다른 계열");
  assert.equal(tc.rows[3][2], "없음");
  assert.equal(tc.kev, 1);
  // 높음 이상·실제 공격만: Tomcat 1 + lodash 1
  assert.equal(f.onlyHighRows, 2);
  // 의존성 분석 → 바로 검사: 그 패키지 하나만 묻고(Bitnami 없음) 지원 종료는 붙는다
  assert.equal(f.handoffInput, "org.apache.tomcat.embed:tomcat-embed-core:9.0.80\ncom.example:util:1.0.0");
  assert.equal(f.handoff.summary, "결과: 2개 중 1개에 취약점");
  assert.equal(f.handoff.sections[0].rows.length, 3);
  assert.match(f.handoff.sections[0].advice.at(-1), /9\.0 계열은 2027-03-31 에 지원이 끝납니다/);
  assert.equal(f.handoff.clean, "알려진 취약점 없음: com.example:util 1.0.0");
  // 바깥 요청은 이 네 곳뿐 (취약점마다 상세를 따로 묻지 않는다)
  assert.deepEqual(f.requests, ["api.first.org/data/v1/epss", "api.osv.dev/v1/query", "api.osv.dev/v1/querybatch", "endoflife.date/api/v1/products/tomcat", "raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json"]);

  for (const b of BROWSERS) {
    const l = R[b].live;
    assert.deepEqual(l.errors, [], `${b}: 실제 API 페이지 오류`);
    assert.deepEqual(l.notes, [], `${b}: 받지 못한 자료 (CORS?)`);
    assert.deepEqual(l.hosts, API_HOSTS, `${b}: 요청한 곳`);
    assert.equal(l.summary, "결과: 2개 중 2개에 취약점", b);
    const [tomcat, lodash] = l.sections;
    assert.equal(tomcat.title, "Apache Tomcat 9.0.80", b);
    assert.ok(tomcat.rows >= 40 && tomcat.kev >= 1, `${b}: Tomcat ${tomcat.rows}건, KEV ${tomcat.kev}`);
    assert.match(tomcat.first, /^9\.0\.\d+ 로 올리세요 \(9\.0 계열 최신/, b);
    assert.equal(lodash.title, "lodash (npm) 4.17.20", b);
    assert.ok(lodash.rows >= 3, `${b}: lodash ${lodash.rows}건`);
  }
}
