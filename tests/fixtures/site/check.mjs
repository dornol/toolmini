// tests/fixtures/site/make.sh 의 결과(<폴더>/{chromium,firefox,webkit}.json) 를 판정한다 (단위 시험·Docker 시험이 함께 쓴다)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// 바깥으로 나가는 요청: 페이지를 열 때는 공개 참고 자료만, 누를 때는 그 도구가 하는 일만
export const EXTERNAL = {
  load: {
    "/links": ["endoflife.date"],
    "/trending": ["api.github.com", "huggingface.co"],
  },
  click: {
    "/dns": ["cloudflare-dns.com", "dns.google"],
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
  "@noble/post-quantum": ["/keypair", "/pq-keypair"],
  bcryptjs: ["/password-hash"],
  "hash-wasm": ["/hash", "/password-hash"],
  diff: ["/diff"],
  "jq-wasm": ["/jq"],
  qrcode: ["/qr"],
  "sql-formatter": ["/sql"],
  yaml: [
    "/boot-upgrade",
    "/docker",
    "/openapi-diff",
    "/requests",
    "/spring-config",
    "/yaml",
  ],
  // 예제에 mermaid 그림이 있어 열 때 그린다. mermaid 12 는 기본 배치가 elk 라 elkjs(1.4MB)도 받는다
  mermaid: ["/md-to-pdf"],
  elkjs: ["/md-to-pdf"],
  roughjs: ["/md-to-pdf"],
  "d3-shape": ["/md-to-pdf"],
  dompurify: ["/md-to-pdf"],
  marked: ["/md-to-pdf"],
  "highlight.js": ["/md-to-pdf"],
};
const COMMON = ["src", "svelte", "@sveltejs/kit", "@lucide/svelte"];
const JS_KB = { default: 900, "/md-to-pdf": 3200 };

/** routes: 있어야 할 페이지 ('/' 와 '/json' 같은 것) */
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
        assert.ok(
          EXTERNAL[phase]?.[route]?.includes(host),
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
