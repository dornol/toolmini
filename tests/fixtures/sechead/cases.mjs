// 보안 헤더 시험 사례: 브라우저에 실제로 걸 헤더와 그때 해 볼 일(probe). 예상은 src/lib/sechead.ts 가 낸다 (check.mjs)
// SELF·CROSS 는 browser.mjs 가 띄우는 두 출처 (포트만 다름)
export const SELF = "http://127.0.0.1:8001";
export const CROSS = "http://127.0.0.1:8002";
export const NONCE = "abc123XYZ789nonceQWE";
export const INLINE = "window.r.inline=1";
export const HANDLER = "window.r.attr=1";
export const STYLE = "#st{color:rgb(1,2,3)}";
export const STYLE_ATTR = "color:rgb(4,5,6)";

/** 페이지 안에서 해 보는 일과 sechead.ts 의 Probe (dyn 은 nonce 스크립트가 만든 스크립트) */
export const PROBES = {
  inline: { kind: "inline-script", text: INLINE },
  nonce: { kind: "inline-script", text: "", nonce: NONCE },
  self: { kind: "script", url: SELF + "/s.js", parserInserted: true },
  cross: { kind: "script", url: CROSS + "/c.js", parserInserted: true },
  data: { kind: "script", url: "data:text/javascript,window.r.data=1", parserInserted: true },
  dyn: { kind: "script", url: CROSS + "/dyn.js", parserInserted: false },
  attr: { kind: "attr", text: HANDLER },
  eval: { kind: "eval" },
  style: { kind: "inline-style", text: STYLE },
  styleattr: { kind: "style-attr", text: STYLE_ATTR },
  img: { kind: "img", url: CROSS + "/i.png" },
  fetch: { kind: "connect", url: CROSS + "/data" },
};

/** 해시는 sechead.ts 가 아니라 node crypto 로 (같은 값이 나와야 맞는 것) */
import crypto from "node:crypto";
const h = (s) => `'sha256-${crypto.createHash("sha256").update(s).digest("base64")}'`;

// csp: Content-Security-Policy 헤더들 (배열 원소 하나가 헤더 하나), ro: Report-Only 헤더들
export const CSP_CASES = [
  { id: "none", csp: [] },
  { id: "default-self", csp: ["default-src 'self'"] },
  { id: "default-self-inline", csp: ["default-src 'self' 'unsafe-inline'"] },
  { id: "inline-with-nonce", csp: [`script-src 'self' 'unsafe-inline' 'nonce-${NONCE}'`] },
  { id: "nonce-strict-dynamic", csp: [`script-src 'nonce-${NONCE}' 'strict-dynamic'`] },
  { id: "strict-dynamic-no-nonce", csp: ["script-src 'strict-dynamic' 'self'"] },
  { id: "inline-strict-dynamic", csp: ["script-src 'self' 'unsafe-inline' 'strict-dynamic'"] },
  { id: "unsafe-eval", csp: ["script-src 'self' 'unsafe-eval'"] },
  { id: "star", csp: ["script-src *"] },
  { id: "scheme-http", csp: ["script-src http:"] },
  { id: "scheme-data", csp: ["script-src data:"] },
  { id: "host-port", csp: ["script-src 'self' 127.0.0.1:8002"] },
  { id: "host-path", csp: ["script-src 'self' http://127.0.0.1:8002/c.js"] },
  { id: "host-dir", csp: ["script-src 'self' http://127.0.0.1:8002/js/"] },
  { id: "default-none", csp: ["default-src 'none'"] },
  { id: "script-overrides-default", csp: ["default-src 'self'; script-src 'unsafe-inline'"] },
  { id: "style-self", csp: ["style-src 'self'"] },
  { id: "style-inline-img-self", csp: ["style-src 'self' 'unsafe-inline'; img-src 'self'"] },
  { id: "connect-self", csp: ["connect-src 'self'"] },
  { id: "two-headers", csp: ["script-src 'self' 'unsafe-inline'", "script-src 'self'"] },
  { id: "comma-two-policies", csp: ["script-src 'self' 'unsafe-inline', script-src 'self'"] },
  { id: "elem-vs-script", csp: ["script-src-elem 'self' 'unsafe-inline'; script-src 'none'"] },
  { id: "unsafe-hashes", csp: [`script-src 'self' 'unsafe-hashes' ${h(HANDLER)}`] },
  { id: "hash-without-unsafe-hashes", csp: [`script-src 'self' ${h(HANDLER)}`] },
  { id: "inline-hash", csp: [`script-src 'self' ${h(INLINE)}`] },
  { id: "style-hash", csp: [`style-src ${h(STYLE)}`] },
  { id: "typo", csp: ["scirpt-src 'none'"] },
  { id: "self-unquoted", csp: ["script-src self"] },
  { id: "style-attr-inline", csp: ["default-src 'self'; style-src-attr 'unsafe-inline'"] },
  { id: "duplicate-directive", csp: ["script-src 'self'; script-src 'unsafe-inline'"] },
  { id: "uppercase", csp: ["SCRIPT-SRC 'SELF'"] },
  { id: "report-only", csp: [], ro: ["default-src 'none'"] },
  { id: "enforce-and-report-only", csp: ["script-src 'self' 'unsafe-inline'"], ro: ["default-src 'none'"] },
  { id: "empty-script-src", csp: ["script-src"] },
];

// 담기는 페이지(SELF/frame)의 X-Frame-Options·CSP, 담는 쪽은 같은 출처(SELF)·다른 출처(CROSS)
export const FRAME_CASES = [
  { id: "none" },
  { id: "xfo-deny", xfo: ["DENY"] },
  { id: "xfo-sameorigin", xfo: ["SAMEORIGIN"] },
  { id: "xfo-lower", xfo: ["sameorigin"] },
  { id: "xfo-allow-from", xfo: [`ALLOW-FROM ${CROSS}`] },
  { id: "xfo-invalid", xfo: ["NONE"] },
  { id: "xfo-list", xfo: ["SAMEORIGIN, DENY"] },
  { id: "xfo-two-headers", xfo: ["SAMEORIGIN", "DENY"] },
  { id: "xfo-same-twice", xfo: ["SAMEORIGIN", "SAMEORIGIN"] },
  { id: "fa-none", csp: ["frame-ancestors 'none'"] },
  { id: "fa-self", csp: ["frame-ancestors 'self'"] },
  { id: "fa-cross", csp: [`frame-ancestors ${CROSS}`] },
  { id: "fa-star", csp: ["frame-ancestors *"] },
  { id: "fa-star-with-xfo-deny", csp: ["frame-ancestors *"], xfo: ["DENY"] },
  { id: "fa-self-with-xfo-allow", csp: ["frame-ancestors 'self'"], xfo: [`ALLOW-FROM ${CROSS}`] },
  { id: "fa-report-only", ro: ["frame-ancestors 'none'"] },
  { id: "default-none-no-fa", csp: ["default-src 'none'"] },
];

export const REFERRER_CASES = [null, "no-referrer", "no-referrer-when-downgrade", "same-origin", "origin", "strict-origin", "origin-when-cross-origin", "strict-origin-when-cross-origin", "unsafe-url", "foo", "no-referrer, origin", "origin, foo", "unsafe-url, bar, same-origin", "ORIGIN", ""];
/** 이 주소의 페이지에서 링크·그림으로 나간다 (쿼리·#조각이 어떻게 남는지) */
export const REF_PAGE = "/ref?secret=s3cret&n=1#frag";

// 한 응답에 Set-Cookie 를 하나씩 (이름이 겹치지 않게)
export const COOKIE_CASES = [
  "c_plain=1; Path=/",
  "c_secure=1; Path=/; Secure",
  "c_httponly=1; Path=/; HttpOnly",
  "c_ss_none=1; Path=/; SameSite=None",
  "c_ss_none_secure=1; Path=/; SameSite=None; Secure",
  "c_ss_lax=1; Path=/; SameSite=Lax",
  "c_ss_bogus=1; Path=/; SameSite=Bogus",
  "__Host-ok=1; Path=/; Secure",
  "__Host-nosecure=1; Path=/",
  "__Host-path=1; Path=/x; Secure",
  "__Host-domain=1; Path=/; Secure; Domain=127.0.0.1",
  "__host-lower=1; Path=/x; Secure",
  "__Secure-ok=1; Path=/; Secure",
  "__Secure-nosecure=1; Path=/",
  "__SECURE-upper=1; Path=/",
  "c_domain_other=1; Path=/; Domain=example.com",
  "c_domain_self=1; Path=/; Domain=127.0.0.1",
  "c_maxage0=1; Path=/; Max-Age=0",
  "c_expired=1; Path=/; Expires=Thu, 01 Jan 2004 00:00:00 GMT",
  "c_partitioned=1; Path=/; Partitioned",
  "c_partitioned_secure=1; Path=/; Secure; Partitioned",
  "c_long=1; Path=/; Max-Age=63072000",
];
