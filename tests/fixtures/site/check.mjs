// tests/fixtures/site/make.sh 의 결과(<폴더>/{chromium,firefox,webkit}.json) 를 판정한다 (단위 시험·Docker 시험이 함께 쓴다)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// 바깥으로 나가는 요청: 페이지를 열 때는 공개 참고 자료만, 누를 때는 그 도구가 하는 일만
export const EXTERNAL = {
  load: {
    "/links": ["endoflife.date"],
    "/trending": ["api.github.com", "huggingface.co"],
    // 실제 공격 취약점: 열 때 CISA KEV 공개 목록을 받는다 (보내는 것 없음)
    "/kev": ["raw.githubusercontent.com"],
  },
  click: {
    "/dns": ["cloudflare-dns.com", "dns.google"],
    // 「검사」: 넣은 이름·버전을 OSV 에 묻는다 (예시를 넣고 누를 때). 의존성 분석의 「취약점 전체 검사」는 /vuln 으로 넘어가 바로 묻는다
    "/vuln": ["api.osv.dev"],
    "/deps": ["api.osv.dev"],
    // 「다시 시도」는 목록을 다시 받고, 예시의 「내 버전 검사」는 버전 줄을 OSV 에 묻는다
    "/kev": ["raw.githubusercontent.com", "api.osv.dev"],
    "/links": ["endoflife.date"],
    "/trending": ["api.github.com", "huggingface.co"],
    // 모델은 처음 누를 때 Hugging Face 에서 받는다
    "/ocr": ["huggingface.co"],
    "/bg-remove": ["huggingface.co"],
    "/image-edit": ["huggingface.co"],
    "/image-convert": ["huggingface.co"],
  },
};
// 입력칸에 넣은 글이 실리는 요청: DNS 조회만 (질의할 도메인을 DoH 서버로 보낸다고 홈 화면에 적혀 있다)
export const LEAK = { "/dns": ["cloudflare-dns.com", "dns.google"] };
// 첫 로딩에 받아도 되는 큰 패키지 (그 도구가 쓰는 것). 공통(svelte·kit·아이콘·src) 을 뺀 20KB 넘는 패키지는 모두 여기 있어야 한다
const PACKAGES = {
  "@cantoo/pdf-lib": ["/pdf"],
  culori: ["/pdf"],
  fflate: ["/pdf"],
  "html-entities": ["/pdf"],
  "@noble/ciphers": ["/aes", "/jasypt", "/keystore"],
  "@noble/curves": [
    "/curl",
    "/jasypt",
    "/jwt",
    "/keystore",
    "/oauth",
    "/ssh",
    "/tls",
    "/x509",
  ],
  "@noble/hashes": [
    "/aes",
    "/curl",
    "/jasypt",
    "/jwt",
    "/keypair",
    "/keystore",
    "/oauth",
    "/pq-keypair",
    "/ssh",
    "/tls",
    "/x509",
  ],
  // x509.ts 가 ML-DSA 서명 인증서 체인도 검증해서(verifySignature) 인증서를 읽는 페이지는 처음부터 싣는다.
  // 0.8.0 까지는 같은 코드가 @noble/hashes 로 잡혔고 0.8.1 에서 자체 해시 도우미(_hashes.js)가 생겨 이름이 바뀌었다 (실제 늘어난 것은 6~7KB)
  "@noble/post-quantum": ["/keypair", "/pq-keypair", "/x509", "/tls", "/curl", "/keystore", "/jasypt"],
  bcryptjs: ["/password-hash"],
  "hash-wasm": ["/hash", "/password-hash"],
  diff: ["/diff"],
  "jq-wasm": ["/jq"],
  // /otp 는 열자마자 인증 앱에 등록할 otpauth:// QR 을 보여 준다
  qrcode: ["/qr", "/otp"],
  "sql-formatter": ["/sql"],
  yaml: [
    "/boot-upgrade",
    "/docker",
    "/openapi-diff",
    "/requests",
    "/spring-config",
    "/yaml",
  ],
  // 예제에 mermaid 그림(flowchart)이 있어 열 때 그린다. mermaid 13 은 쓰는 다이어그램 패키지만 받는다
  // (12 는 elkjs 1.4MB 까지 받아 첫 로딩 JS 가 2.7MB 였다)
  mermaid: ["/md-to-pdf"],
  "@mermaid-js/core": ["/md-to-pdf"],
  "@mermaid-js/shared": ["/md-to-pdf"],
  "@mermaid-js/mermaid-base": ["/md-to-pdf"],
  "@mermaid-js/diagram-flowchart": ["/md-to-pdf"],
  dompurify: ["/md-to-pdf"],
  marked: ["/md-to-pdf"],
  "highlight.js": ["/md-to-pdf"],
};
const COMMON = ["src", "svelte", "@sveltejs/kit", "@lucide/svelte"];
const JS_KB = { default: 900, "/md-to-pdf": 1300 };

/** routes: 있어야 할 페이지 ('/' 와 '/json' 같은 것) */
// 세 브라우저의 결과가 달라도 되는 곳 (경로 → [{ step: 단계 이름 정규식, why }])
export const SAME_EXCEPT = {};
// 같은 입력의 결과(본문 글·입력칸 값의 해시)가 세 브라우저에서 같은지. 다르면 결과 글(<브라우저>-texts.json, 있으면)에서 처음 다른 줄을 보여 준다
function sameOutputs(R, dir) {
  const [c, ...others] = ["chromium", "firefox", "webkit"];
  const texts = (b) => {
    const f = path.join(dir, `${b}-texts.json`);
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
  };
  let steps = 0;
  for (const [route, o] of Object.entries(R[c].pages)) {
    const base = o.outputs;
    assert.ok(base?.length, `${route}: 결과 비교 단계가 없다`);
    steps += base.length;
    for (const b of [c, ...others])
      for (const s of R[b].pages[route].outputs) {
        assert.equal(s.fail, undefined, `${b} ${route} ${s.step}: ${s.fail}`);
        assert.ok(
          !s.unsettled,
          `${b} ${route} ${s.step}: 8초 안에 화면이 멈추지 않음`,
        );
      }
    for (const b of others) {
      const xs = R[b].pages[route].outputs;
      assert.deepEqual(
        xs.map((x) => x.step),
        base.map((x) => x.step),
        `${b} ${route}: 결과 비교 단계`,
      );
      xs.forEach((x, i) => {
        if (x.hash === base[i].hash) return;
        if (SAME_EXCEPT[route]?.some((e) => e.step.test(x.step))) return;
        let where = "결과 글 파일이 없어 해시만 비교";
        const ta = texts(c)?.[route]?.[i]?.text;
        const tz = texts(b)?.[route]?.[i]?.text;
        if (ta !== undefined && tz !== undefined) {
          const a = ta.split("\n");
          const z = tz.split("\n");
          const j = a.findIndex((l, n) => l !== z[n]);
          where = `${j + 1}번째 줄\n  chromium: ${a[j]?.slice(0, 200)}\n  ${b}: ${z[j]?.slice(0, 200)}`;
        }
        assert.fail(
          `${route} ${x.step}: ${b} 결과가 chromium 과 다르다 (${where})`,
        );
      });
    }
  }
  assert.ok(steps > 250, `결과 비교 단계 ${steps}개`);
}

export function checkSite(dir, routes) {
  const R = Object.fromEntries(
    ["chromium", "firefox", "webkit"].map((b) => [
      b,
      JSON.parse(fs.readFileSync(path.join(dir, `${b}.json`), "utf8")),
    ]),
  );
  for (const [b, r] of Object.entries(R)) {
    assert.deepEqual(
      Object.keys(r.pages).sort(),
      [...routes].sort(),
      `${b}: 모든 페이지`,
    );
    let clicked = 0;
    for (const [route, o] of Object.entries(r.pages)) {
      const s = o.smoke;
      const at = `${b} ${route}`;
      assert.deepEqual(s.errors, [], `${at}: 페이지 오류`);
      assert.deepEqual(s.console, [], `${at}: 콘솔 오류·하이드레이션 경고`);
      assert.deepEqual(s.missing, [], `${at}: 같은 출처 404`);
      clicked += s.clicked;
      for (const e of new Set(s.external)) {
        const [phase, host] = e.split(" ");
        // 열 때 부르는 곳(load)은 항목마다 나눠 부르기도 해서, 느린 브라우저에서는 다음 단계 요청으로 적힐 수 있다 (CI 의 WebKit /links)
        assert.ok(
          EXTERNAL[phase]?.[route]?.includes(host) ||
            EXTERNAL.load[route]?.includes(host),
          `${at}: 바깥 요청 ${e}`,
        );
      }
      for (const e of new Set(s.leaks))
        assert.ok(
          LEAK[route]?.includes(e.split(" ")[1]),
          `${at}: 입력한 글이 실린 요청 ${e}`,
        );
      if (b !== "firefox")
        for (const k of ["mobile", "mobile-after"])
          assert.equal(
            o[k].over,
            0,
            `${at}: 360px 폭에서 가로로 ${o[k].over}px 넘침 (${k}) ${o[k].culprits.join(" ; ")}`,
          );
    }
    assert.ok(clicked > 600, `${b}: 누른 버튼 ${clicked}개`);
    // 표시 문자열 검사가 실제로 잡는지: DNS 조회는 입력한 도메인을 보내야 한다
    assert.ok(
      r.pages["/dns"].smoke.leaks.length > 0,
      `${b}: /dns 에서 입력이 실린 요청을 잡지 못함 (검사가 동작하지 않음)`,
    );
  }
  sameOutputs(R, dir);
  const c = R.chromium;
  for (const [theme, low] of Object.entries(c.themes))
    assert.deepEqual(low, [], `테마 ${theme}: 4.5:1 미만`);
  assert.equal(Object.keys(c.themes).length, 8);
  for (const [route, o] of Object.entries(c.pages)) {
    for (const k of ["axe-light", "axe-dark", "axe-after"])
      assert.deepEqual(
        o[k].map((v) => `${v.id} ${v.targets.join(" | ")} ${v.why}`),
        [],
        `${route}: axe ${k}`,
      );
    const kb = o.keyboard;
    assert.equal(kb.trap, null, `${route}: Tab 이 ${kb.trap} 에 갇힘`);
    assert.deepEqual(kb.missed, [], `${route}: Tab 으로 닿지 않는 요소`);
    assert.deepEqual(kb.noRing, [], `${route}: 초점 표시가 없는 요소`);
    const w = o.weight;
    assert.ok(
      w.kb.js <= (JS_KB[route] ?? JS_KB.default),
      `${route}: 첫 로딩 JS ${w.kb.js}KB`,
    );
    assert.ok(w.kb.css <= 250, `${route}: 첫 로딩 CSS ${w.kb.css}KB`);
    for (const p of Object.keys(w.packages))
      if (!COMMON.includes(p))
        assert.ok(
          PACKAGES[p]?.includes(route),
          `${route}: 첫 로딩에 ${p} ${w.packages[p]}KB (이 페이지에 필요한가?)`,
        );
  }
  return R;
}

/** 저장소의 src/routes 에서 페이지 목록 (llms.txt 같은 +server 는 뺀다) */
export function routesOf(root) {
  const dir = path.join(root, "src/routes");
  return [
    "/",
    ...fs
      .readdirSync(dir)
      .filter((d) => fs.existsSync(path.join(dir, d, "+page.svelte")))
      .map((d) => "/" + d),
  ];
}
