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
/** 내려받은 CSV·Markdown (세 브라우저가 같은 파일을 내야 한다: 위의 fake 비교에 들어 있다) */
function checkExports(f) {
  const e = f.exports;
  const rows = (t) => t.replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
  assert.equal(e.csv.name, "vuln-2026-12-21.csv");
  assert.ok(e.csv.text.startsWith("\uFEFF대상,버전,생태계,취약점,CVE,등급,점수,고쳐진 버전,다른 계열,실제 공격(KEV 추가일),랜섬웨어,EPSS,공개일,출처,내용,올릴 버전,링크\r\n"), "BOM·머리줄·CRLF");
  // 거르기 전 전부: 취약점 있는 대상의 줄 수 + 취약점 없는 대상 한 줄씩
  const found = f.direct.sections.reduce((n, s) => n + s.rows.length, 0);
  assert.equal(rows(e.csv.text).length, 1 + found + 1);
  assert.match(e.csv.text, /\r\nApache Tomcat,9\.0\.80,Maven,CVE-2099-1001,CVE-2099-1001,심각,9\.8,9\.0\.99,,2099-01-05,예,0\.97,/);
  assert.match(e.csv.text, /\r\nlodash \(npm\),4\.17\.21,npm,,,없음,.*,알려진 취약점 없음,,\r\n/);
  // 엑셀: 요약·취약점 시트 (전후 비교를 켰으면 셋째 시트), 글은 inlineStr
  assert.equal(e.xlsx.name, "vuln-2026-12-21.xlsx");
  assert.deepEqual(Object.keys(e.xlsx.parts).sort(), ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]);
  assert.match(e.xlsx.parts["xl/workbook.xml"], /<sheet name="요약" sheetId="1" r:id="rId1"\/><sheet name="취약점" sheetId="2" r:id="rId2"\/>/);
  assert.match(e.xlsx.parts["xl/worksheets/sheet2.xml"], /<c r="B2" t="inlineStr"><is><t xml:space="preserve">9\.0\.80<\/t><\/is><\/c>/);
  assert.match(e.compareXlsx.parts["xl/workbook.xml"], /<sheet name="전후 비교" sheetId="3"/);
  assert.equal(e.md.name, "vuln-2026-12-21.md");
  assert.match(e.md.text, /^# 취약점 검사 결과\n\n- 검사한 날: 2026-12-21\n- 대상 4개 중 3개에 취약점\n/);
  assert.match(e.md.text, /\n## 요약\n\n\| 대상 \| 버전 \| 취약점 \|/);
  assert.match(e.md.text, /\n## 알려진 취약점 없음 \(1개\)\n\nlodash \(npm\) 4\.17\.21\n$/);
  assert.match(e.compareMd.text, /\n## 올리기 전후: 해결 \d+ · 새로 생김 \d+ · 남음 \d+\n- Apache Tomcat: 9\.0\.80 → 9\.0\.107/);
  assert.equal(e.kev.name, "kev-2026-12-21.csv");
  assert.ok(e.kev.text.startsWith("\uFEFFCVE,추가일,업체,제품,이름,랜섬웨어,조치 기한,조치,설명,CWE,내 제품\r\n"));
  // 화면의 「전체」 그대로 4건, 내 제품(예시의 tomcat·Fortinet) 표시, 수식은 ' 로 막고 따옴표·줄바꿈은 따옴표 안에
  assert.equal(e.kev.text.match(/\r\nCVE-2099-\d+,/g).length, 4);
  assert.deepEqual([...e.kev.text.matchAll(/\r\n(CVE-2099-\d+),.*?,(예)?(?=\r\n)/gs)].filter((m) => m[2]).map((m) => m[1]), ["CVE-2099-1001", "CVE-2099-4002"]);
  assert.ok(e.kev.text.includes(`,"'=HYPERLINK(""http://example.invalid"",""Discontinue use"")","Synthetic injection, see ""notes"".\nSecond line.",,\r\n`), "수식 막기·따옴표·줄바꿈");
}

/**
 * make-export.sh 가 실제 프로그램으로 연 결과 (export-readers.json): CSV 는 LibreOffice·Python csv, xlsx 는 openpyxl·LibreOffice, Markdown 은 cmark-gfm
 * f 는 browser-chromium.json 의 fake (내려받은 것과 화면을 맞춰 본다)
 */
export function checkExportReaders(r, f) {
  const c = r.csv;
  // 대조군: 막지 않은 수식은 정말 수식으로 읽힌다 → 막은 칸은 글
  assert.equal(c.control.calc[1][1][1], "f", "대조군: LibreOffice 가 =… 를 수식으로 읽어야 막은 것이 의미가 있다");
  const k4003 = c.kev.calc.find((row) => row[0][0] === "CVE-2099-4003");
  assert.deepEqual(k4003[7], [`'=HYPERLINK("http://example.invalid","Discontinue use")`, "s"], "수식으로 읽히지 않음");
  assert.deepEqual(k4003[8], ['Synthetic injection, see "notes".\nSecond line.', "s"], "따옴표·쉼표·줄바꿈이 한 칸에");
  for (const name of ["vuln", "kev"]) {
    assert.equal(c[name].calc.length, c[name].python.length, `${name}: LibreOffice 와 Python csv 의 줄 수`);
    assert.ok(c[name].python.every((row) => row.length === c[name].python[0].length), `${name}: 칸 수가 모두 같음`);
    assert.deepEqual(c[name].calc[0].map((x) => x[0]), c[name].python[0], `${name}: 머리줄(한글)이 그대로`);
  }
  assert.equal(c.vuln.python.length, f.exports.csv.text.split("\r\n").filter(Boolean).length);
  // 같은 값을 CSV 와 xlsx 로: CSV 는 LibreOffice 가 형식을 바꾸고, xlsx 는 글 그대로 (그래서 엑셀로 볼 때는 xlsx)
  const vals = ["2.10", "2.0", "1.10", "00123", "2099-01-05", "1e5", "TRUE", "=1+1", "9.0.80"];
  assert.deepEqual(c.probe.calc.slice(1).map((row) => row[0]), [[2.1, "n"], [2, "n"], [1.1, "n"], [123, "n"], ["2099-01-05T00:00:00", "d"], [100000, "n"], [true, "b"], ["'=1+1", "s"], ["9.0.80", "s"]]);
  for (const who of ["openpyxl", "libreoffice"]) {
    const p = c["xlsx-probe"][who].probe.cells;
    assert.deepEqual(p.slice(1).map((row) => row[0]), vals.map((v) => [v, "s"]), `${who}: xlsx 의 글은 글 그대로`);
    assert.deepEqual(p.slice(1).map((row) => row[1][1]), vals.map(() => "n"), `${who}: 숫자 칸은 숫자`);
    // 내려받은 결과: 시트·머리줄·틀 고정·필터, 버전·날짜는 글, 건수·점수·EPSS 는 숫자
    const book = c["xlsx-ours"][who];
    assert.deepEqual(Object.keys(book), ["요약", "취약점"], who);
    assert.deepEqual(Object.keys(c["xlsx-ours-compare"][who]), ["요약", "취약점", "전후 비교"], who);
    for (const sh of Object.values(book)) {
      assert.equal(sh.freeze, "A2", `${who}: 머리줄 틀 고정`);
      assert.equal(sh.bold, true, `${who}: 굵은 머리줄`);
      assert.match(sh.filter, /^A1:[A-Z]+\d+$/, `${who}: 자동 필터`);
    }
    const rows = book["취약점"].cells;
    assert.deepEqual(rows.map((row) => row.map((x) => x[0] ?? "")), c.vuln.python.map((row, ri) => row.map((x, i) => ri && (i === 6 || i === 11) && x !== "" ? Number(x) : x)), `${who}: xlsx 취약점 시트 = CSV 와 같은 값`);
    const col = (n) => rows[0].findIndex((x) => x[0] === n);
    for (const row of rows.slice(1)) {
      assert.equal(row[col("버전")][1], "s");
      if (row[col("공개일")][0]) assert.equal(row[col("공개일")][1], "s", "날짜도 글 그대로");
      if (row[col("점수")][0] != null) assert.equal(row[col("점수")][1], "n");
      if (row[col("EPSS")][0] != null) assert.equal(row[col("EPSS")][1], "n");
    }
    const sum = book["요약"].cells;
    assert.deepEqual(sum.slice(1).map((row) => [row[0][0], row[1][0], row[3]]), f.direct.table.map((t) => [t[0], t[1], [Number(t[2]), "n"]]).concat([["lodash (npm)", "4.17.21", [0, "n"]]]), `${who}: 요약 = 화면의 요약 표 + 취약점 없는 것`);
  }
  // Markdown: cmark-gfm 이 표로 그리고, 줄마다 칸 수가 머리줄과 같고, 취약점 링크는 OSV
  const m = r.md.vuln;
  assert.deepEqual(m.heads, ["취약점 검사 결과", "요약", ...f.direct.sections.map((x) => x.title), "알려진 취약점 없음 (1개)"]);
  assert.equal(m.tables.length, 1 + f.direct.sections.length, "요약 표 + 대상마다 표");
  for (const t of m.tables) assert.ok(t.every((row) => row.length === t[0].length), "표의 칸 수");
  assert.deepEqual(m.tables[0].slice(1).map((row) => [row[0], row[1], row[2]]), f.direct.table.map((t) => [t[0], t[1], t[2]]));
  assert.deepEqual(m.tables.slice(1).map((t) => t.length - 1), f.direct.sections.map((x) => x.rows.length), "대상마다 취약점 줄 수 = 화면");
  assert.ok(m.links.length >= 1 && m.links.every((u) => u.startsWith("https://osv.dev/vulnerability/")), m.links.join(" "));
  assert.ok(r.md.compare.heads.some((h) => /^올리기 전후: 해결 \d+ · 새로 생김 \d+ · 남음 \d+$/.test(h)));
}

export function checkBrowsers(dir) {
  const R = Object.fromEntries(BROWSERS.map((b) => [b, JSON.parse(fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"))]));
  for (const b of BROWSERS) assert.deepEqual(R[b].fake, R.chromium.fake, `${b}: 합성 자료 결과가 Chromium 과 다르다`);
  const f = R.chromium.fake;
  assert.deepEqual(f.errors, [], "페이지 오류");
  assert.equal(f.parsed, "4개");
  assert.equal(f.inputErrors.length, 1);
  assert.match(f.inputErrors[0], /^3째 줄 foo 1\.0: 모르는 이름/);
  assert.equal(f.direct.summary, "결과: 4개 중 3개에 취약점");
  checkExports(f);
  assert.deepEqual(f.direct.table.map((r) => [r[0], r[1], r[2], r[4]]), [
    ["Apache Tomcat", "9.0.80", "4", "9.0.125"],
    ["lodash (npm)", "4.17.20", "1", "4.17.21"],
    ["Apache Tomcat", "8.5.100", "1", "11.0.2 (새 계열)"],
  ]);
  assert.equal(f.direct.clean, "알려진 취약점 없음 1개: lodash (npm) 4.17.21");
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
  assert.equal(f.handoff.clean, "알려진 취약점 없음 1개: com.example:util 1.0.0");
  // 바깥 요청은 이 네 곳뿐. 패키지 검사는 취약점마다 상세를 따로 묻지 않고, 번호로 찾을 때만 그 번호와 별칭을 묻는다
  assert.deepEqual(f.requests, [
    "api.first.org/data/v1/epss",
    "api.osv.dev/v1/query",
    "api.osv.dev/v1/querybatch",
    "api.osv.dev/v1/vulns/BIT-tomcat-2099-1001",
    "api.osv.dev/v1/vulns/CVE-2099-0404",
    "api.osv.dev/v1/vulns/CVE-2099-1001",
    "api.osv.dev/v1/vulns/CVE-2099-4001",
    "api.osv.dev/v1/vulns/DEBIAN-CVE-2099-1001",
    "api.osv.dev/v1/vulns/GHSA-0001-aaaa-0001",
    "endoflife.date/api/v1/products/debian",
    // Dockerfile 의 node:16 (합성 자료에 없어 404 → 알림만)
    "endoflife.date/api/v1/products/nodejs",
    "endoflife.date/api/v1/products/tomcat",
    "raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json",
  ]);

  // CVE 번호 찾아보기: CVE 원본 + GitHub·Bitnami 별칭을 합쳐 패키지 3개, 없는 번호는 알림
  assert.equal(f.idParsed, "취약점 번호 2개");
  assert.equal(f.lookup.summary, "결과: 취약점 번호 2개");
  const [cve, missing] = f.lookup.ids;
  assert.equal(cve.title, "CVE-2099-1001");
  assert.deepEqual(cve.badges, ["심각 10", "실제 공격 중 · 랜섬웨어", "EPSS 97%"]);
  assert.equal(cve.text[0], "Synthetic: remote code execution through partial PUT");
  assert.deepEqual(cve.rows.map((r) => `${r[0]} ${r[1]}`), ["Maven org.apache.tomcat:tomcat-catalina", "Maven org.apache.tomcat.embed:tomcat-embed-core", "Bitnami tomcat"]);
  assert.match(cve.rows[0][2], /^9\.0\.0\.M1 이상 9\.0\.99 미만→ 9\.0\.99/);
  assert.equal(missing.title, "CVE-2099-0404");
  assert.match(missing.text[0], /OSV 에서 찾지 못했습니다/);
  // pom.xml: 적힌 버전 하나, 버전 없는 것은 줄 번호와 이유
  assert.equal(f.pomParsed, "pom.xml 에서 1개");
  assert.equal(f.pomErrors.length, 1);
  assert.match(f.pomErrors[0], /^6째 줄 org\.example:managed: 버전이 없습니다/);
  assert.equal(f.pom.sections[0].title, "org.apache.tomcat.embed:tomcat-embed-core 9.0.80");
  // JAR 분석 → 바로 검사: pom.properties 가 있는 jar 만 (없는 plain-1.0.jar 는 빠짐)
  assert.equal(f.jarButton, "취약점 전체 검사 (1)");
  assert.equal(f.jarInput, "org.apache.tomcat.embed:tomcat-embed-core:9.0.80");
  assert.equal(f.jar.summary, "결과: 1개 중 1개에 취약점");

  // 운영체제 패키지: 배포판 지원 종료(날짜가 지났으면 끝남), dpkg 규칙, 겹치는 공지(DSA)는 빠지고 못 고친 것은 「없음」
  assert.equal(f.osParsed, "Debian 12 패키지 2개");
  assert.equal(f.os.summary, "결과: 2개 중 1개에 취약점");
  assert.deepEqual(f.os.os, ["Debian 12: endoflife.date", "이 판의 최신 포인트 릴리스: 12.15", "12 (Bookworm) 계열은 2026-06-10 에 지원이 끝났습니다. 새 취약점은 고쳐지지 않습니다. 지원 중인 13 · 13.3 계열로 옮기세요."]);
  assert.equal(f.os.sections.length, 1);
  assert.equal(f.os.sections[0].title, "openssl 3.0.11-1~deb12u1");
  assert.equal(f.os.sections[0].advice[0], "3.0.11-1~deb12u2 이상으로 올리세요 (이 계열에서 고친 취약점 1건이 모두 고쳐지는 버전)");
  assert.deepEqual(f.os.sections[0].rows.map((r) => [r[0].split(" ")[0], r[1], r[2]]), [["CVE-2099-3001", "심각 9.8", "3.0.11-1~deb12u2"], ["CVE-2099-3002", "낮음", "없음"]]);
  assert.equal(f.osFixedRows, 1, "고친 버전 있는 것만");
  // 커널: 알려진 261건 중 실제 공격 목록에 오른 1건만 상세
  assert.equal(f.kernel.sections.length, 1);
  assert.equal(f.kernel.sections[0].title, "linux 6.1.76-1");
  assert.match(f.kernel.sections[0].advice[0], /^알려진 취약점이 261건이나 돼 .*: 1건$/);
  assert.match(f.kernel.sections[0].advice[1], /^커널은 배포판의 최신 커널 패키지로/);
  assert.ok(f.kernel.sections[0].advice.includes("6.1.99-1 이상으로 올리세요 (이 계열에서 고친 취약점 1건이 모두 고쳐지는 버전)"));
  assert.deepEqual(f.kernel.sections[0].rows.map((r) => [r[0].split(" ")[0], r[2]]), [["CVE-2099-1001", "6.1.99-1"]]);
  assert.equal(f.kernel.sections[0].kev, 1);
  // 올리기 전후 비교
  assert.equal(f.compareParsed, "3개 → 올린 뒤 2개 비교");
  assert.equal(f.compare.summary, "결과: 올린 뒤 2개 중 1개에 취약점");
  assert.equal(f.compare.compare.title, "올리기 전후: 해결 3 · 새로 생김 0 · 남음 2");
  assert.deepEqual(f.compare.compare.rows.map((r) => r.slice(0, 5).join(" | ")), ["Apache Tomcat | 9.0.80 → 9.0.107 | 2 | 0 | 2", "lodash (npm) | 4.17.20 → 4.17.21 | 1 | 0 | 0", "org.example:gone | 1.0 → (뺌) | 0 | 0 | 0"]);
  // 실제 공격 취약점(KEV): 기본 30일, 지난번 뒤 새 것, 내 제품 강조·저장, 내 버전 검사, 확인함, CVE → /vuln?q=
  const k = f.kev;
  const cves = (x) => x.rows.map((r) => `${r.cve}${r.mine ? "*" : ""}`);
  assert.equal(k.first.title, "목록 2건");
  assert.equal(k.first.fresh, "지난번 뒤로 새로 2건");
  assert.deepEqual(cves(k.first), ["CVE-2099-1001", "CVE-2099-4001"]);
  assert.match(k.first.rows[1].cells[0], /^2026-12-18\s*새$/);
  assert.equal(k.watched.watch, "5개 · 전체 목록에서 2건이 이름이 맞음");
  assert.deepEqual(cves(k.watched), ["CVE-2099-1001*", "CVE-2099-4001"]);
  assert.match(k.watched.rows[0].cells[2], /^Apache · Tomcat\s*내 제품: tomcat 9\.0\.80$/);
  assert.equal(k.stored, "tomcat 9.0.80\nFortinet\nIvanti\nMicrosoft Exchange\nCitrix NetScaler");
  assert.deepEqual(cves(k.mine), ["CVE-2099-1001*", "CVE-2099-4002*"]);
  assert.deepEqual(cves(k.fresh), ["CVE-2099-4001", "CVE-2099-4002*"]);
  assert.deepEqual(cves(k.search), ["CVE-2099-4002*"]);
  assert.match(k.search.rows[0].cells[1], /랜섬웨어/);
  assert.deepEqual(k.versions, ["Apache Tomcat 9.0.80: 실제 공격 중인 취약점 1건 (CVE-2099-1001). 9.0.125 로 올리세요. 자세히"]);
  assert.equal(k.afterSeen.title, "목록 4건");
  assert.equal(k.afterSeen.fresh, "");
  assert.equal(k.reloaded.title, "목록 2건");
  assert.equal(k.reloaded.fresh, "");
  assert.equal(k.reloaded.watch, "5개 · 전체 목록에서 2건이 이름이 맞음");
  assert.equal(k.link.summary, "결과: 취약점 번호 1개");
  assert.equal(k.link.ids[0].title, "CVE-2099-4001");
  // 내 제품 목록 파일: 저장한 파일을 다른 목록에 불러오면 없는 줄만 뒤에 붙는다
  assert.equal(f.exports.kevWatch.name, "kev-watch-2026-12-21.txt");
  assert.match(f.exports.kevWatch.text, /^# toolmini 실제 공격 취약점\(KEV\) 내 제품 목록 · 2026-12-21\ntomcat 9\.0\.80\nFortinet\n/);
  assert.equal(k.imported.msg, "watch.txt: 4줄 추가, 1줄은 이미 있음");
  assert.equal(k.imported.text, "fortinet\nExample Extra 1.0\ntomcat 9.0.80\nIvanti\nMicrosoft Exchange\nCitrix NetScaler");
  // Dockerfile 베이스 이미지 → /vuln: 계열만 적힌 Node 16 은 지원 종료만, Debian 12 는 지원 끝남, Tomcat 9.0.80 은 취약점
  assert.deepEqual(f.dockerBases.map((t) => t.split("\n")[1]), ["node:16", "bitnami/tomcat:9.0.80-debian-12-r0"]);
  assert.match(f.dockerBases[1], /Tomcat 9\.0\.80\s*·\s*Debian 12/);
  assert.equal(f.dockerVuln.summary, "결과: 1개 중 1개에 취약점");
  assert.deepEqual(f.dockerVuln.sections.map((x) => x.title), ["Apache Tomcat 9.0.80"]);
  assert.match(f.dockerVuln.eol[0], /^Node\.js 16\n\n버전이 계열\(16\)까지만 있어 취약점은 보지 않았습니다/);
  assert.match(f.dockerVuln.eol[1], /^Debian 12: endoflife\.date[\s\S]*2026-06-10 에 지원이 끝났습니다/);

  for (const b of BROWSERS) {
    const l = R[b].live;
    // 실제 배포판 공지·KEV 목록도 CORS 로 통한다
    assert.match(l.os.summary, /^결과: 2개 중 [12]개에 취약점$/, b);
    assert.match(l.os.os.at(-1), /^12 \(Bookworm\) 계열/, b);
    assert.ok(l.os.sections.some((s) => s.title === "openssl 3.0.11-1~deb12u1" && s.rows > 5 && /^3\.0\.\d+-\S+ 이상으로 올리세요/.test(s.first)), `${b}: ${JSON.stringify(l.os.sections)}`);
    assert.match(l.kev.total, /^전체 \d{4,}건 · 7일 \d+ · 30일 \d+ · 목록 날짜 \d{4}-\d\d-\d\d$/, b);
    assert.deepEqual(l.errors, [], `${b}: 실제 API 페이지 오류`);
    assert.deepEqual(l.notes, [], `${b}: 받지 못한 자료 (CORS?)`);
    assert.deepEqual(l.hosts, API_HOSTS, `${b}: 요청한 곳`);
    assert.equal(l.summary, "결과: 취약점 번호 1개 · 2개 중 2개에 취약점", b);
    // Log4Shell: GitHub 별칭을 따라가 log4j-core 범위, 실제 공격 중
    const [log4] = l.ids;
    assert.equal(log4.title, "CVE-2021-44228", b);
    assert.ok(log4.badges.some((x) => /^심각/.test(x)) && log4.badges.some((x) => x.startsWith("실제 공격 중")), `${b}: ${log4.badges}`);
    assert.ok(log4.packages.includes("org.apache.logging.log4j:log4j-core"), `${b}: ${log4.packages}`);
    const [tomcat, lodash] = l.sections;
    assert.equal(tomcat.title, "Apache Tomcat 9.0.80", b);
    assert.ok(tomcat.rows >= 40 && tomcat.kev >= 1, `${b}: Tomcat ${tomcat.rows}건, KEV ${tomcat.kev}`);
    assert.match(tomcat.first, /^9\.0\.\d+ 로 올리세요 \(9\.0 계열 최신/, b);
    assert.equal(lodash.title, "lodash (npm) 4.17.20", b);
    assert.ok(lodash.rows >= 3, `${b}: lodash ${lodash.rows}건`);
  }
}
