// 사이트 전체 페이지 점검 (site.test.mjs 는 site.ts 메타·sitemap): tests/fixtures/site/make.sh 가 모든 페이지를 Chromium·Firefox·WebKit 에서 열고 본문의 버튼을 모두 눌러 본 결과.
// 오류·바깥 요청·입력이 실린 요청·axe·테마 대비·Tab 이동·360px 넘침·첫 로딩 패키지를 check.mjs 가 판정한다.
import { it } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkSite,
  routesOf,
  EXTERNAL,
  LEAK,
} from "../fixtures/site/check.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const OUT = new URL("../fixtures/site/out/", import.meta.url).pathname;

it("모든 페이지가 세 브라우저에서 오류 없이 열리고, 버튼을 눌러도 오류·바깥 요청·넘침이 없다", () => {
  const R = checkSite(OUT, routesOf(ROOT));
  assert.ok(Object.keys(R.chromium.pages).length >= 70);
});

// 판정이 실제로 잡아내는지: 저장된 결과를 하나씩 망가뜨려 본다
it.each([
  [
    "페이지 오류",
    (R) =>
      R.firefox.pages["/json"].smoke.errors.push(
        "click: TypeError: x is undefined",
      ),
  ],
  [
    "하이드레이션 경고",
    (R) =>
      R.webkit.pages["/diff"].smoke.console.push("load: hydration_mismatch"),
  ],
  [
    "같은 출처 404",
    (R) => R.chromium.pages["/gclog"].smoke.missing.push("load 404 /_app/x.js"),
  ],
  [
    "허용하지 않은 바깥 요청",
    (R) => R.chromium.pages["/json"].smoke.external.push("load cdn.example"),
  ],
  [
    "열 때 하는 DNS 요청",
    (R) => R.chromium.pages["/dns"].smoke.external.push("load dns.google"),
  ],
  [
    "입력이 실린 요청",
    (R) => R.webkit.pages["/jwt"].smoke.leaks.push("click api.example"),
  ],
  ["검사가 /dns 를 못 잡음", (R) => (R.firefox.pages["/dns"].smoke.leaks = [])],
  [
    "360px 넘침",
    (R) =>
      (R.webkit.pages["/yaml"]["mobile-after"] = {
        over: 12,
        culprits: ["box pre"],
      }),
  ],
  [
    "axe 위반",
    (R) =>
      R.chromium.pages["/aes"]["axe-after"].push({
        id: "label",
        impact: "critical",
        nodes: 1,
        targets: ["#x"],
        why: "",
      }),
  ],
  [
    "테마 대비",
    (R) =>
      R.chromium.themes.nord.push("text-base-content/60 on bg-base-200 4.08"),
  ],
  ["Tab 갇힘", (R) => (R.chromium.pages["/fakedata"].keyboard.trap = "input")],
  [
    "초점 표시 없음",
    (R) => R.chromium.pages["/"].keyboard.noRing.push('a "Diff"'),
  ],
  [
    "다른 페이지로 샌 패키지",
    (R) => (R.chromium.pages["/json"].weight.packages.mermaid = 685),
  ],
  ["첫 로딩 JS 예산", (R) => (R.chromium.pages["/json"].weight.kb.js = 1200)],
  ["빠진 페이지", (R) => delete R.webkit.pages["/cron"]],
])("망가뜨리면 잡는다: %s", (_, mutate) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-site-"));
  const R = Object.fromEntries(
    ["chromium", "firefox", "webkit"].map((b) => [
      b,
      JSON.parse(fs.readFileSync(path.join(OUT, `${b}.json`), "utf8")),
    ]),
  );
  mutate(R);
  for (const [b, r] of Object.entries(R))
    fs.writeFileSync(path.join(dir, `${b}.json`), JSON.stringify(r));
  try {
    assert.throws(() => checkSite(dir, routesOf(ROOT)), assert.AssertionError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 홈 화면의 "어디에도 전송되지 않습니다" 예외 안내가 실제로 바깥에 요청하는 페이지를 모두 적고 있는지
it("홈 안내문이 바깥에 요청하는 페이지(열 때·누를 때·입력을 보낼 때)를 모두 적는다", () => {
  const home = fs.readFileSync("src/routes/+page.svelte", "utf8");
  const tools = fs.readFileSync("src/lib/tools.ts", "utf8");
  // 안내문에 쓰는 짧은 이름 (도구 목록 이름의 앞부분), 별칭 페이지는 그 도구 이름으로
  const said = {
    "/dns": "DNS 조회",
    "/links": "개발 링크 모음",
    "/trending": "트렌딩",
    "/ocr": "글자 인식",
    "/bg-remove": "이미지 편집",
    "/image-edit": "이미지 편집",
    "/image-convert": "이미지 편집",
  };
  const pages = new Set([
    ...Object.keys(EXTERNAL.load),
    ...Object.keys(EXTERNAL.click),
    ...Object.keys(LEAK),
  ]);
  for (const p of pages) {
    assert.ok(said[p], `${p}: 홈 안내문에 쓸 이름을 정하세요`);
    assert.ok(home.includes(said[p]), `${p}: 홈 안내문에 "${said[p]}" 가 없다`);
    const slug = p.slice(1);
    if (tools.includes(`slug: '${slug}'`))
      assert.match(
        tools,
        new RegExp(`slug: '${slug}'[^}]*name: '[^']*${said[p].split(" ")[0]}`),
        `${p}: 도구 이름과 안내문 이름이 다르다`,
      );
  }
  for (const host of ["endoflife.date", "GitHub", "Hugging Face", "DoH"])
    assert.ok(home.includes(host), host);
});
