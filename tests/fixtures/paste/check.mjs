// make-browser.sh 가 남긴 browser-<브라우저>.json 판정: 세 브라우저가 같고, 화면에 보인 값이 라이브러리 계산과 같아야 한다
// (추천 = detect.ts, UA 표 = useragent.ts parseUA, 진법 = radix.ts, MIME = mime.ts, 목록 = 받은 글 그대로)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CASES, NAMES, UAS } from "./cases.mjs";
import { detect } from "../../../src/lib/detect.ts";
import { tools } from "../../../src/lib/tools.ts";
import { parseUA, KIND_LABEL } from "../../../src/lib/useragent.ts";
import * as RX from "../../../src/lib/radix.ts";
import { searchMime, parseContentType } from "../../../src/lib/mime.ts";

export const BROWSERS = ["chromium", "firefox", "webkit"];
const DEVICE = { desktop: "PC", mobile: "휴대폰", tablet: "태블릿", other: "기타" };
const SURE = (s) => (s >= 90 ? "확실" : s >= 60 ? "아마" : "그럴 수도");
const byId = Object.fromEntries(CASES.map((c) => [c.id, c]));

/** 화면에 그린 UA 표 한 줄 (accesslog +page.svelte 와 같은 꼴) */
const uaRow = (ua) => {
  const p = parseUA(ua);
  return [ua, p.browser + (p.inApp ? ` (${p.inApp} 앱 안)` : ""), p.version ?? "-", p.os + (p.osVersion ? " " + p.osVersion : ""), DEVICE[p.device], KIND_LABEL[p.kind]];
};

export function checkBrowsers(dir) {
  const read = (b) => JSON.parse(fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"));
  const [c, ...rest] = BROWSERS.map(read);
  for (const o of rest) assert.deepEqual({ ...o, which: c.which }, c, `${o.which} 가 chromium 과 다르다`);
  assert.deepEqual(c.errors, []);
  assert.deepEqual(Object.keys(c.cases), CASES.map((x) => x.id), "cases.mjs 의 입력을 모두 봤다");
  assert.deepEqual(Object.values(NAMES), Object.keys(NAMES).map((s) => tools.find((t) => t.slug === s)?.name), "NAMES 가 tools.ts 와 같다");

  for (const [id, r] of Object.entries(c.cases)) {
    const want = detect(byId[id].text).map((x) => ({ name: tools.find((t) => t.slug === x.slug).name, note: x.note ?? null, sure: SURE(x.score), reason: x.reason }));
    // 홈 추천 목록 = detect() 결과 그대로 (순서·근거·확실/아마)
    assert.deepEqual(r.home.items, want, `${id}: 추천 목록`);
    if (!byId[id].pick) continue;
    assert.equal(r.home.items[0].name, NAMES[byId[id].pick], `${id}: 첫 추천`);
    assert.equal(r.url, `/${byId[id].pick}/`, id);
    assert.equal(r.handoffLeft, null, `${id}: 넘긴 글이 sessionStorage 에 남았다`);
  }

  // UA: 줄마다 parseUA 와 같은 표, 「User-Agent:」·CRLF·빈 줄은 빼고, 경고 없이. 입력 칸에는 붙여 넣은 글 그대로 (CRLF 는 브라우저가 LF 로)
  const ua = (id) => c.cases[id].tool;
  assert.deepEqual(ua("ua-many").rows, UAS.map(uaRow));
  assert.equal(ua("ua-many").title, `User-Agent 해석 (${UAS.length}줄)`);
  assert.deepEqual(ua("ua-one-header").rows, [uaRow(UAS[1])]);
  assert.deepEqual(ua("ua-crlf-blank").rows, [uaRow(UAS[0]), uaRow(UAS[2])]);
  assert.deepEqual(ua("ua-tool").rows, [uaRow("okhttp/4.12.0")]);
  for (const id of ["ua-many", "ua-one-header", "ua-crlf-blank", "ua-tool"]) {
    assert.equal(ua(id).warning, 0, id);
    assert.equal(ua(id).input, byId[id].text.replace(/\r\n/g, "\n"), id);
  }
  // 대표 값을 눈으로도: 카카오톡 앱 안 WebView, 봇, 도구
  assert.deepEqual(ua("ua-many").rows[3].slice(1, 6), ["Chrome Mobile WebView (KakaoTalk 앱 안)", "131.0.6778.135", "Android 14", "휴대폰", "사람(브라우저)"]);
  assert.equal(ua("ua-many").rows[2][5], "검색·미리보기 봇");
  assert.equal(ua("ua-many").rows[4][5], "HTTP 도구·라이브러리");

  // 진법: 진법 변환 칸에 넣고 그 칸이 화면에 보이게. 2·8·10·16진 값은 radix.ts 와 같고 (10진은 3자리 쉼표), 2의 보수 표도
  for (const id of ["radix-bin", "radix-hex-neg", "radix-oct"]) {
    const t = c.cases[id].tool;
    assert.equal(t.input, byId[id].text, id);
    assert.equal(t.inView, true, `${id}: 진법 칸이 화면 밖`);
    const v = RX.parseRadix(byId[id].text);
    const plain = (s) => s.replace(/[_,]/g, "");
    assert.deepEqual(t.rows.map(([l, x]) => [l, plain(x)]), [["2진", RX.toRadix(v.value, 2)], ["8진", RX.toRadix(v.value, 8)], ["10진", RX.toRadix(v.value, 10)], ["16진", RX.toRadix(v.value, 16)]], id);
  }
  assert.deepEqual(c.cases["radix-bin"].tool.rows.map((x) => x[1]), ["1011_0010", "262", "178", "b2"]);
  assert.match(c.cases["radix-bin"].tool.twos, /^비트 .* 8 178 -78 b2 /);
  assert.equal(c.cases["radix-hex-neg"].tool.rows[2][1], "-2,147,483,648");
  assert.match(c.cases["radix-hex-neg"].tool.twos, / 32 2147483648 -2147483648 8000_0000 64 18446744071562067968 -2147483648 ffff_ffff_8000_0000$/);

  // MIME: MIME 탭에서 「Content-Type:」 을 뗀 값으로 찾고, 형식·매개변수 풀이와 맞는 확장자가 mime.ts 와 같다
  for (const id of ["mime-header", "mime-xlsx"]) {
    const t = c.cases[id].tool;
    const q = byId[id].text.replace(/^content-type\s*:\s*/i, "");
    assert.equal(t.tab, "MIME 형식", id);
    assert.equal(t.query, q, id);
    const ct = parseContentType(q);
    assert.equal(t.ct, `형식 ${ct.type}` + Object.entries(ct.params).map(([k, v]) => `· ${k}=${v}`).join(" "), id);
    assert.deepEqual(t.first, searchMime(q).slice(0, 3).map((m) => ["." + m.ext, m.std]), id);
  }
  assert.deepEqual(c.cases["mime-xlsx"].tool.first, [[".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]]);

  // OTP: 비밀키 칸에 그대로, 오류 없이 (띄어 쓴 소문자도 받는다)
  for (const id of ["otp-secret", "otp-spaced"]) assert.deepEqual(c.cases[id].tool, { secret: byId[id].text, error: null }, id);

  // 목록: 목록 탭, 목록 A 에 그대로, 겹친 줄 풀이
  assert.deepEqual(c.cases["list-dups"].tool, { tab: "목록 비교 · 정렬", a: byId["list-dups"].text, count: "결과 5개", dups: "A 에서 여러 번 나온 것 2개: apple ×2 · banana ×2" });

  // 알아보지 못한 글은 텍스트 도구 하나, 다른 형식이 분명하면 목록 탭은 없다
  assert.deepEqual(c.cases.plain.home.items.map((x) => x.name), [NAMES.text]);
  assert.ok(!c.cases["curl-not-list"].home.items.some((x) => x.note === "목록 탭"));
  assert.equal(c.cases["curl-not-list"].home.items[0].name, "curl 변환 · -v 분석");
  return c;
}
