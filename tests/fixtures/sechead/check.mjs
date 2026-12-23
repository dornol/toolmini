// make-browser.sh 가 남긴 browser-<브라우저>.json 판정: 세 브라우저가 실제로 막은 것·보낸 Referer·저장한 쿠키가 sechead.ts 의 예상과 같은지
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as S from "../../../src/lib/sechead.ts";
import { CSP_CASES, FRAME_CASES, REFERRER_CASES, COOKIE_CASES, PROBES, SELF, CROSS } from "./cases.mjs";

export const BROWSERS = ["chromium", "firefox", "webkit"];
const policies = (c) => [...(c.csp ?? []).flatMap((v) => S.splitPolicies(v)), ...(c.ro ?? []).flatMap((v) => S.splitPolicies(v, true))];

/** sechead.ts 가 예상한 결과 (브라우저 저장본과 같은 꼴) */
export function expected(engine) {
  const csp = {};
  for (const c of CSP_CASES) {
    const got = {};
    for (const [k, p] of Object.entries(PROBES)) got[k] = S.cspAllows(policies(c), p, SELF) ? 1 : 0;
    // nonce 스크립트가 돌아야 dyn 을 만든다
    got.dyn = got.dyn && got.nonce;
    csp[c.id] = got;
  }
  const frame = {};
  for (const c of FRAME_CASES) {
    const h = { csp: policies(c), xfo: c.xfo ?? [] };
    frame[c.id] = { same: S.frameAllowed(h, SELF + "/frame", SELF) ? 1 : 0, cross: S.frameAllowed(h, SELF + "/frame", CROSS) ? 1 : 0 };
  }
  const referrer = {};
  for (const p of REFERRER_CASES) {
    const pol = p === null ? null : S.referrerPolicy([p]).policy;
    const page = `${SELF}/ref?${p === null ? "" : `p=${encodeURIComponent(p)}&`}secret=s3cret&n=1#frag`;
    referrer[p === null ? "(없음)" : JSON.stringify(p)] = {
      page,
      "img-same": S.referrerSent(pol, page, SELF + "/echo.png"),
      "img-cross": S.referrerSent(pol, page, CROSS + "/echo.png"),
      "nav-same": S.referrerSent(pol, page, SELF + "/echo"),
      "nav-cross": S.referrerSent(pol, page, CROSS + "/echo"),
    };
  }
  const cookies = {};
  for (const host of ["127.0.0.1", "localhost"]) cookies[host] = Object.fromEntries(COOKIE_CASES.map((raw) => { const c = S.parseSetCookie(raw); return [c.name, S.cookieVerdict(c, { https: false, host }, engine).stored ? 1 : 0]; }));
  return { csp, frame, referrer, cookies };
}

export function checkBrowsers(dir) {
  const out = [];
  for (const b of BROWSERS) {
    const o = JSON.parse(fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"));
    assert.equal(o.which, b);
    const want = expected(b);
    assert.deepEqual(Object.fromEntries(Object.entries(o.csp).map(([k, v]) => [k, v.got])), want.csp, `${b}: CSP`);
    assert.deepEqual(o.frame, want.frame, `${b}: iframe`);
    assert.deepEqual(o.referrer, want.referrer, `${b}: Referer`);
    assert.deepEqual(o.cookies, want.cookies, `${b}: 쿠키`);
    // 막혔으면 위반 이벤트가 났다 (막지 않은 사례는 Report-Only 만 보고)
    for (const c of CSP_CASES) {
      const blocked = Object.values(want.csp[c.id]).some((x) => !x);
      if (blocked) assert.ok(o.csp[c.id].violations.length, `${b} ${c.id}: 막았는데 securitypolicyviolation 이 없음`);
      if (!blocked && !c.ro) assert.deepEqual(o.csp[c.id].violations, [], `${b} ${c.id}`);
    }
    out.push(o);
  }
  return out;
}
