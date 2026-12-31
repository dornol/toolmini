// 빌드한 사이트의 모든 페이지를 실제 브라우저로 열어 본다 → <출력 폴더>/<브라우저>.json
//   모든 브라우저: 열 때와 본문(main)의 버튼을 하나씩 누를 때 페이지 오류·콘솔 오류·하이드레이션 경고·같은 출처 404,
//                  다른 출처로 나가려는 요청 (모두 막고 적어 둔다: 열 때 / 누를 때)
//   chromium 만:   axe-core (light·dark 테마), 360px 폭 가로 넘침, Tab 으로 돌아 다니기 (갇힘·초점 표시),
//                  첫 로딩에 받는 JS·CSS·wasm 크기와 그 안의 패키지 (소스맵으로)
//   webkit:        360px 폭 가로 넘침도
//   모든 브라우저: 같은 입력의 결과 (같은 언어·시간대·시각·난수에서 "예시" 버튼과 scenarios.mjs 의 입력을 넣고 본문 글·입력칸 값을 적는다: check.mjs 가 비교)
// node run.mjs <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import * as pw from "playwright";
import { SCENARIOS } from "./scenarios.mjs";
import { EXTERNAL } from "./check.mjs";

const [root, outDir, which] = process.argv.slice(2);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
};
const file = (p) => {
  p = path.join(root, p);
  if (fs.existsSync(p) && fs.statSync(p).isDirectory())
    p = path.join(p, "index.html");
  if (!fs.existsSync(p) && fs.existsSync(p + ".html")) p += ".html";
  return fs.existsSync(p) ? p : null;
};
const server = http.createServer((req, res) => {
  const p = file(decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p)
    return res
      .writeHead(404, { "content-type": TYPES[".html"] })
      .end(fs.readFileSync(path.join(root, "404.html")));
  res
    .writeHead(200, {
      "content-type": TYPES[path.extname(p)] ?? "application/octet-stream",
    })
    .end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

// 페이지: 빌드 폴더의 index.html 이 있는 폴더 (licenses·reader 는 도구가 아니라 뺀다)
const routes = [
  "/",
  ...fs
    .readdirSync(root)
    .filter(
      (d) =>
        !["_app", "licenses", "reader"].includes(d) &&
        fs.existsSync(path.join(root, d, "index.html")),
    )
    .sort()
    .map((d) => "/" + d),
];
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;
const pages = only ? routes.filter((r) => only.includes(r)) : routes;

const browser = await pw[which].launch();
const out = { browser: `${which} ${browser.version()}`, pages: {} };
const texts = {};
const cut = (s, n = 160) => String(s).replace(/\s+/g, " ").slice(0, n);

async function open(
  route,
  { width = 1280, height = 800, theme, click = false, fixed = false } = {},
) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    // 결과 비교용: 세 브라우저가 같은 언어·시간대·시각·난수에서 시작한다
    ...(fixed ? { locale: "ko-KR", timezoneId: "Asia/Seoul" } : {}),
    acceptDownloads: true,
    permissions:
      which === "chromium" ? ["clipboard-read", "clipboard-write"] : [],
  });
  if (theme)
    await ctx.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const rec = { errors: [], console: [], missing: [], external: [], leaks: [] };
  let phase = "load";
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (u.origin === base || u.protocol === "data:" || u.protocol === "blob:")
      return r.continue();
    rec.external.push(`${phase} ${u.host}`);
    return r.abort("blockedbyclient");
  });
  await ctx.addInitScript(noPrint);
  if (fixed) await ctx.addInitScript(seedRandom);
  const page = await ctx.newPage();
  if (fixed)
    await page.clock.setFixedTime(new Date("2026-03-15T03:04:05.678Z"));
  page.on("pageerror", (e) => rec.errors.push(`${phase}: ${cut(e.message)}`));
  page.on("console", (m) => {
    const t = m.text();
    // 막은 바깥 요청의 "Failed to load resource" 는 external 로 이미 적었다
    if (
      m.type() === "error" &&
      !/Failed to load resource|ERR_BLOCKED_BY_CLIENT|blocked by client|due to access control checks|NetworkError|Load failed|Cross-Origin Request Blocked/i.test(
        t,
      )
    )
      rec.console.push(`${phase}: ${cut(t)}`);
    else if (/hydrat/i.test(t)) rec.console.push(`${phase}: ${cut(t)}`);
  });
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.origin === base && r.status() >= 400)
      rec.missing.push(`${phase} ${r.status()} ${u.pathname}`);
  });
  // 입력칸에 넣은 표시 문자열이 요청 주소나 본문에 실리면 적는다 (같은 출처 포함)
  page.on("request", (q) => {
    const u = q.url();
    let body = "";
    try {
      body = q.postData() ?? "";
    } catch {}
    if (u.includes(MARK) || body.includes(MARK))
      rec.leaks.push(`${phase} ${new URL(u).host}`);
  });
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  page.on("download", (d) => d.cancel().catch(() => {}));
  const loaded = [];
  page.on("requestfinished", (q) => {
    const u = new URL(q.url());
    if (u.origin === base && phase === "load") loaded.push(u.pathname);
  });
  await page.goto(base + route, { waitUntil: "load" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(300);
  // 열 때 바깥에서 받는 페이지(EXTERNAL.load)는 그 요청이 나올 때까지 (느린 CI 의 WebKit 은 onMount 가 늦어 다음 단계 요청으로 잘못 적힌다)
  for (const host of EXTERNAL.load[route] ?? [])
    for (let i = 0; i < 100 && !rec.external.includes(`load ${host}`); i++)
      await page.waitForTimeout(100);
  const r = { rec, page, ctx, loaded };
  if (click) {
    phase = "fill";
    r.filled = await fillAll(page);
    phase = "click";
    r.clicked = await clickAll(page, route);
  }
  return r;
}

// 본문의 보이는 글 입력칸에 표시 문자열을 넣는다 (아무 글이나 넣어도 페이지 오류가 없어야 하고, 이 글이 바깥으로 나가면 안 된다)
const MARK = "zqmarker7";
async function fillAll(page) {
  return page.evaluate((m) => {
    let n = 0;
    for (const e of document.querySelectorAll(
      "main textarea, main input:not([type]), main input[type=text], main input[type=search], main input[type=url], main input[type=email]",
    )) {
      if (e.disabled || e.readOnly || !e.getClientRects().length) continue;
      // 한 줄 입력칸은 도메인 모양 (DNS 조회처럼 실제로 바깥에 묻는 도구가 그 값을 보내는지 보려고), 여러 줄은 JSON·글 섞어서
      e.value =
        e.type === "url"
          ? `https://${m}.example/${m}`
          : e.type === "email"
            ? `${m}@${m}.example`
            : e.tagName === "TEXTAREA"
              ? `${m} ${m}.example {"${m}":1}`
              : `${m}.example`;
      e.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
      n++;
    }
    return n;
  }, MARK);
}

// 본문의 보이는 버튼을 앞에서부터 하나씩 누른다 (누르면 버튼이 늘거나 줄 수 있어 매번 다시 찾는다, 40개까지)
async function clickAll(page, route) {
  const seen = new Set();
  let n = 0;
  for (let i = 0; i < 60 && n < 40; i++) {
    const btns = page.locator("main button:visible");
    const count = await btns.count().catch(() => 0);
    let target = null;
    for (let j = 0; j < count; j++) {
      const b = btns.nth(j);
      const key =
        cut(
          `${await b.getAttribute("aria-label").catch(() => "")}|${await b.innerText().catch(() => "")}`,
          60,
        ) +
        "#" +
        j;
      if (seen.has(key)) continue;
      seen.add(key);
      if (await b.isDisabled().catch(() => true)) continue;
      target = b;
      break;
    }
    if (!target) break;
    n++;
    await target.click({ timeout: 2000, noWaitAfter: true }).catch(() => {});
    await page.waitForTimeout(150);
    if (
      new URL(page.url()).pathname.replace(/\/$/, "") !==
      route.replace(/\/$/, "")
    ) {
      await page.goto(base + route).catch(() => {});
      await page.waitForTimeout(300);
    }
  }
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(500);
  return n;
}

// ── 세 브라우저의 결과 비교: 같은 입력이면 화면의 글·입력칸 값이 같아야 한다 ──
// 난수(Math.random·getRandomValues·randomUUID)는 같은 씨앗에서, 시각은 고정 (WebCrypto 의 generateKey 는 못 고정한다)
function seedRandom() {
  let s = 0x2545f491;
  const r = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = r;
  crypto.getRandomValues = (a) => {
    const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    for (let i = 0; i < b.length; i++) b[i] = (r() * 256) | 0;
    return a;
  };
  crypto.randomUUID = () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
}
// 인쇄(/md-to-pdf 의 PDF 저장)는 하지 않는다: 헤드리스 Firefox 는 print() 뒤로 브라우저 전체가 클릭을 받지 않는다
// (같은 브라우저의 다른 페이지까지). 미리보기 iframe 의 창도 같게
function noPrint() {
  const stub = () => {};
  window.print = stub;
  const d = Object.getOwnPropertyDescriptor(
    HTMLIFrameElement.prototype,
    "contentWindow",
  );
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      const w = d.get.call(this);
      try {
        if (w) w.print = stub;
      } catch {}
      return w;
    },
  });
}
// 본문의 보이는 글과 입력칸 값 (줄 끝 공백만 정리)
async function snapshot(page) {
  return page.evaluate(() => {
    const m = document.querySelector("main");
    if (!m) return "";
    const vals = [];
    for (const e of m.querySelectorAll("textarea, input, select")) {
      if (!e.getClientRects().length) continue;
      if (e.type === "checkbox" || e.type === "radio")
        vals.push(`[${e.id || e.name}]${e.checked ? "on" : "off"}`);
      else if (e.type !== "file")
        vals.push(`[${e.id || e.name || e.type}]${e.value}`);
    }
    // innerText 가 브라우저마다 다른 곳은 잠깐 숨긴다: select 의 option 글(Chromium 만 넣음), 그래프 SVG 의 눈금 글(줄 나눔이 다름), 화면 낭독기용 글(WebKit 만 넣음)
    const hid = [...m.querySelectorAll("select, svg, .sr-only")].filter(
      (e) => !e.closest("svg") || e.matches("svg"),
    );
    const old = hid.map((e) => e.style.display);
    hid.forEach((e) => (e.style.display = "none"));
    const text = m.innerText;
    hid.forEach((e, i) => (e.style.display = old[i]));
    return (
      (text + "\n--- 입력칸 ---\n" + vals.join("\n"))
        .split(/[\n\t]/) // 표 칸 사이(탭)·빈 줄이 브라우저마다 다르다
        .map((l) => l.trim())
        .filter(Boolean)
        .join("\n")
        // 걸린 시간 (브라우저·기계마다 다르다)
        .replace(/\b\d+(\.\d+)?\s?ms\b/g, "#ms")
    );
  });
}
// 화면이 0.4초 동안 바뀌지 않고 도는 표시(.loading·aria-busy)가 없을 때까지 (계산이 비동기인 도구), 최대 8초
// (느린 CI 에서 /md-to-pdf 의 다이어그램이 「그리는 중」인 채 0.4초 멈춰 있어 그 화면을 결과로 적은 적이 있다)
const busy = (page) =>
  page
    .evaluate(() =>
      [...document.querySelectorAll("main .loading, main [aria-busy=true]")].some((e) => e.checkVisibility()),
    )
    .catch(() => false);
async function settled(page) {
  let prev = null;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(200);
    const cur = await snapshot(page).catch(() => null);
    if (cur !== null && cur === prev && !(await busy(page))) {
      await page.waitForTimeout(200);
      const again = await snapshot(page).catch(() => null);
      if (again === cur) return cur;
    }
    prev = cur;
  }
  return (await snapshot(page).catch(() => "")) + "\n(8초 안에 멈추지 않음)";
}
// 버튼·탭을 먼저 누르고(입력칸이 다른 탭에 있을 수 있다) 입력칸을 채운 뒤, after 의 버튼(실행)을 누른다
async function act(page, step) {
  const press = async (t) => {
    const main = page.locator("main");
    const btn = main.getByRole("button", { name: t, exact: true });
    const b =
      t.startsWith("#") || t.startsWith("[") || t.includes(":visible")
        ? page.locator(t).first()
        : (await btn.count())
          ? btn.first()
          : main.getByRole("tab", { name: t, exact: true }).first();
    await b.click();
    await page.waitForTimeout(100);
  };
  for (const t of [step.click ?? []].flat()) await press(t);
  for (const [sel, v] of Object.entries(step.fill ?? {})) {
    const e = page.locator(sel).first();
    if ((await e.evaluate((x) => x.tagName)) === "SELECT")
      await e.selectOption(v);
    else await e.fill(v);
  }
  for (const t of [step.after ?? []].flat()) await press(t);
}
// 하이드레이션이 끝나야 버튼이 동작한다 (미리 그린 HTML 의 버튼은 그 전에 눌러도 아무 일이 없다):
// 레이아웃이 하이드레이션 뒤에 "최근 도구"를 localStorage 에 적는 것을 신호로 쓴다 (도구가 아닌 페이지는 1초)
async function hydrated(page, route) {
  const slug = route.slice(1);
  if (!slug) return page.waitForTimeout(1000);
  const t0 = Date.now();
  const ok = await page
    .waitForFunction(
      (s) => (localStorage.getItem("recent-tools") ?? "").includes(`"${s}"`),
      slug,
      { timeout: 10000 },
    )
    .then(() => true)
    .catch(() => false);
  if (process.env.DEBUG_HYD)
    console.log("HYD", which, route, ok, Date.now() - t0);
}
async function outputs(route) {
  const a = await open(route, { fixed: true });
  const { page } = a;
  page.setDefaultTimeout(5000);
  // 페이지 이동(시나리오 안의 page.goto)은 실패할 일이 없는 단계라 넉넉히: 5초 기본값이 이동에도 걸려
  // 느린 CI 의 Firefox 가 /http 를 다시 여는 데 5초를 넘겨 실패한 적이 있다 (2026-12-23 run 51304279680). 동작 대기는 5초 그대로
  page.setDefaultNavigationTimeout(30000);
  await hydrated(page, route);
  const res = [];
  const take = async (step) => {
    res.push({ step, text: await settled(page) });
  };
  try {
    await take("열기");
    // 탭마다 (없으면 그대로) 보이는 "예시…" 버튼을 하나씩
    const tabs = await page
      .locator("main [role=tab]:visible")
      .allInnerTexts()
      .catch(() => []);
    for (const tab of tabs.length ? tabs : [null]) {
      if (tab !== null) {
        await page
          .locator("main [role=tab]:visible")
          .getByText(tab, { exact: true })
          .first()
          .click({ timeout: 3000 })
          .catch(() => {});
        // 탭 내용이 따로 불러오는 조각(import())이면 느린 CI 에서 100ms 로는 아직 안 그려져 그 탭의 예시가 빠졌다 (Firefox /http 보안 헤더)
        await settled(page);
      }
      const n = await page.locator("main button:visible").count();
      for (let i = 0; i < n; i++) {
        const b = page.locator("main button:visible").nth(i);
        const t = (await b.innerText().catch(() => "")).trim();
        if (!/^예시/.test(t) || (await b.isDisabled().catch(() => true)))
          continue;
        const label = `${tab ? tab + " · " : ""}${t}`;
        // 느린 CI 의 Firefox 에서 앞 예시(/heap-histo 3개 비교)를 그리는 동안 다음 예시 클릭이 3초를 넘겨
        // 조용히 넘어가고, 앞 예시 화면을 결과로 적어 "결과가 다르다"로 나온 적이 있다 (2026-12-31 run 52890655305).
        // 화면이 멈춘 뒤 한 번 더 누르고, 그래도 안 되면 클릭 실패로 적는다
        const err = await b
          .click({ timeout: 3000 })
          .then(() => null)
          .catch(async () => {
            await settled(page);
            return b
              .click({ timeout: 10000 })
              .then(() => null)
              .catch((e) => e);
          });
        if (err) {
          res.push({
            step: label,
            text: `(시나리오 실패) 예시 버튼 누르기: ${cut(err.message, 200)}`,
          });
          continue;
        }
        await take(label);
      }
    }
    for (const step of SCENARIOS[route] ?? []) {
      try {
        // 단계마다 새로 연다 (앞의 예시·탭 상태를 이어받지 않게). 넘길 글은 홈의 "아무거나 붙여 넣기"와 같게 (handoff.ts)
        await page.evaluate(
          ([slug, text, target]) => {
            localStorage.removeItem("recent-tools");
            if (text !== undefined)
              sessionStorage.setItem(
                "toolmini-handoff",
                JSON.stringify({ slug, text, target, at: Date.now() }),
              );
          },
          [route.slice(1), step.send, step.target],
        );
        await page.goto(base + route);
        await hydrated(page, route);
        await act(page, step);
        await take(step.label);
      } catch (e) {
        res.push({
          step: step.label,
          text: `(시나리오 실패) ${cut(e.message, 200)}`,
        });
      }
    }
  } finally {
    if (a.rec.errors.length)
      res.push({ step: "오류", text: a.rec.errors.join("\n") });
    await a.ctx.close();
  }
  return res;
}

// ── axe ──
const axeSrc = fs.readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
async function axe(page) {
  await page.addScriptTag({ content: axeSrc });
  const res = await page.evaluate(
    async () =>
      await window.axe.run(document, {
        runOnly: {
          type: "tag",
          values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
        },
        resultTypes: ["violations"],
      }),
  );
  return res.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.length,
    targets: v.nodes.slice(0, 4).map((n) => cut(n.target.join(" "), 100)),
    why: cut(
      v.nodes[0]?.any?.[0]?.message ?? v.nodes[0]?.failureSummary ?? "",
      200,
    ),
  }));
}

// ── 가로 넘침: 화면 폭을 넘는 요소 중 가장 바깥 것 (스크롤 상자 안은 괜찮다) ──
async function overflow(page) {
  return page.evaluate(() => {
    const W = document.documentElement.clientWidth;
    const over = document.documentElement.scrollWidth - W;
    if (over <= 1) return { over: 0, culprits: [] };
    const inScroller = (e) => {
      for (
        let p = e.parentElement;
        p && p !== document.body;
        p = p.parentElement
      ) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true;
      }
      return false;
    };
    const name = (e) =>
      e.tagName.toLowerCase() +
      (e.id ? "#" + e.id : "") +
      (typeof e.className === "string" && e.className
        ? "." + e.className.trim().split(/\s+/).slice(0, 3).join(".")
        : "");
    // 원인 후보 둘: ① 넘치는 상자 중 부모는 화면 안에 있는 것 (그 부모가 자식을 못 줄였다)
    //              ② 상자는 화면 안인데 안의 글이 밖으로 나간 것 (overflow: visible, 가장 안쪽)
    const right = (e) => e.getBoundingClientRect().right;
    const out1 = (e) =>
      e.getBoundingClientRect().width > 0 && right(e) > W + 1 && !inScroller(e);
    const spill = (e) =>
      getComputedStyle(e).overflowX === "visible" &&
      e.clientWidth > 0 &&
      e.scrollWidth > e.clientWidth + 1 &&
      !inScroller(e);
    const text = (e) => `"${(e.textContent ?? "").trim().slice(0, 24)}"`;
    const culprits = [];
    for (const e of document.querySelectorAll("main *")) {
      if (out1(e) && !(e.parentElement && out1(e.parentElement)))
        culprits.push(
          `box ${name(e)} ${text(e)} w${Math.round(e.getBoundingClientRect().width)} in ${name(e.parentElement)} w${Math.round(e.parentElement.getBoundingClientRect().width)}`,
        );
      else if (spill(e) && ![...e.children].some(spill) && !out1(e))
        culprits.push(
          `text ${name(e)} ${text(e)} +${e.scrollWidth - e.clientWidth}px`,
        );
    }
    return { over, culprits: culprits.slice(0, 5) };
  });
}

// ── 키보드: Tab 을 눌러 가며 초점이 어디로 가는지 (같은 곳에 머물면 갇힘, 초점 표시가 없으면 적는다) ──
async function keyboard(page) {
  // 초점 모양은 transition 이 끝난 값으로 본다
  await page.addStyleTag({
    content:
      "*,*::before,*::after{transition:none!important;animation:none!important}",
  });
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.scrollTo(0, 0);
  });
  const order = [];
  const noRing = new Set();
  let stuck = 0,
    trap = null;
  // 초점을 받을 수 있는 본문 요소에 표시를 해 두고, Tab 으로 닿지 못한 것을 적는다
  const total = await page.evaluate(() => {
    const all = [
      ...document.querySelectorAll(
        'main a[href], main button, main input, main select, main textarea, main summary, main [tabindex]:not([tabindex="-1"])',
      ),
    ].filter(
      (e) =>
        !e.disabled &&
        e.checkVisibility({
          contentVisibilityAuto: true,
          visibilityProperty: true,
        }) &&
        !e.closest("[inert]"),
    );
    all.forEach((e, i) => (e.dataset.kbIdx = i));
    return all.length;
  });
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press("Tab");
    const f = await page.evaluate(async () => {
      const e = document.activeElement;
      const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
      if (!e || e === document.body) return null;
      // 초점 표시: 초점이 있을 때와 뺐을 때 보이는 모양이 달라야 한다 (outline·그림자·테두리·배경·글자색·밑줄)
      // (label.input 처럼 감싼 요소가 :focus-within 으로 테두리를 그리는 경우가 있어 부모 둘까지 본다)
      const look = () =>
        [e, e.parentElement, e.parentElement?.parentElement]
          .filter(Boolean)
          .map((x) => {
            const s = getComputedStyle(x);
            return [
              s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0
                ? s.outlineColor + s.outlineWidth
                : "",
              s.boxShadow,
              s.borderColor,
              s.backgroundColor,
              s.color,
              s.textDecorationLine,
            ].join("|");
          })
          .join("/");
      // 날짜·시간 칸은 Tab 이 연·월·일 칸 사이를 오가는데 blur·focus 하면 첫 칸으로 돌아가 끝나지 않는다: 이 비교는 건너뛴다
      const segmented = /^(date|time|datetime-local|month|week)$/.test(
        e.type ?? "",
      );
      let ring = true;
      if (!segmented) {
        // (초점에 따라 상태를 바꿔 다시 그리는 경우가 있어 한 프레임 기다린 뒤 본다: md-to-pdf 의 미리보기 iframe)
        const on = look();
        e.blur();
        await frame();
        ring = on !== look();
        e.focus({ focusVisible: true });
        await frame();
      }
      e.dataset.kbSeen = "1";
      const name =
        e.tagName.toLowerCase() +
        (e.id ? "#" + e.id : "") +
        (e.getAttribute("aria-label")
          ? `[${e.getAttribute("aria-label")}]`
          : "") +
        (e.textContent?.trim()
          ? ` "${e.textContent.trim().slice(0, 20)}"`
          : "");
      return {
        name,
        ring,
        segmented,
        inMain: !!e.closest("main"),
        path: (() => {
          const p = [];
          for (let x = e; x && x !== document.body; x = x.parentElement)
            p.push([...(x.parentElement?.children ?? [])].indexOf(x));
          return p.join(".");
        })(),
      };
    });
    if (!f) {
      if (order.length) break;
      else continue;
    }
    const prev = order[order.length - 1];
    if (prev && prev.path === f.path) {
      if (++stuck >= (f.segmented ? 6 : 3)) {
        trap = f.name;
        break;
      }
    } else stuck = 0;
    if (order.some((o) => o.path === f.path) && f.path === order[0].path) break; // 한 바퀴
    order.push(f);
    if (!f.ring) noRing.add(f.name);
  }
  // 라디오는 한 묶음에서 하나만 Tab 으로 닿고 나머지는 화살표로 옮긴다 (data-roving 묶음의 tabindex=-1 단추도 같게: /emoji 의 이모지 2천 개)
  const missed = await page.evaluate(() =>
    [...document.querySelectorAll("main [data-kb-idx]:not([data-kb-seen])")]
      .filter(
        (e) =>
          e.checkVisibility() &&
          !(
            e.getAttribute("tabindex") === "-1" &&
            e.closest("[data-roving]")?.querySelector("[data-kb-seen]")
          ) &&
          !(
            e.type === "radio" &&
            e.name &&
            document.querySelector(
              `input[type=radio][name="${e.name}"][data-kb-seen]`,
            )
          ),
      )
      .map(
        (e) =>
          `${e.tagName.toLowerCase()}${e.type ? "[" + e.type + "]" : ""}${e.getAttribute("tabindex") ? "[tabindex=" + e.getAttribute("tabindex") + "]" : ""} "${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 24)}"`,
      ),
  );
  return {
    reached: order.filter((o) => o.inMain).length,
    focusable: total,
    missed: missed.slice(0, 6),
    trap,
    noRing: [...noRing].slice(0, 6),
  };
}

// ── 첫 로딩 크기와 패키지 ──
const pkgCache = new Map();
function packages(p) {
  if (pkgCache.has(p)) return pkgCache.get(p);
  let r = {};
  try {
    const m = JSON.parse(fs.readFileSync(path.join(root, p + ".map"), "utf8"));
    m.sources.forEach((s, i) => {
      const k = s.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1] ?? "src";
      r[k] = (r[k] ?? 0) + (m.sourcesContent?.[i]?.length ?? 0);
    });
  } catch {
    r = null;
  }
  pkgCache.set(p, r);
  return r;
}
function weight(loaded) {
  const files = [...new Set(loaded)].filter((p) =>
    /\.(js|mjs|css|wasm)$/.test(p),
  );
  const by = { js: 0, css: 0, wasm: 0 };
  const pk = {};
  for (const p of files) {
    const size = fs.statSync(path.join(root, p)).size;
    by[p.endsWith(".css") ? "css" : p.endsWith(".wasm") ? "wasm" : "js"] +=
      size;
    const k = packages(p);
    if (!k) continue;
    const sum = Object.values(k).reduce((a, b) => a + b, 0) || 1;
    for (const [name, n] of Object.entries(k))
      pk[name] = (pk[name] ?? 0) + Math.round((size * n) / sum);
  }
  return {
    kb: Object.fromEntries(
      Object.entries(by).map(([k, v]) => [k, Math.round(v / 1024)]),
    ),
    packages: Object.fromEntries(
      Object.entries(pk)
        .filter(([, v]) => v >= 20 * 1024)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => [k, Math.round(v / 1024)]),
    ),
  };
}

async function check(route) {
  const o = {};
  const a = await open(route, { click: true });
  o.smoke = { ...a.rec, filled: a.filled, clicked: a.clicked };
  if (which === "chromium") {
    o.weight = weight(a.loaded);
    // 예제·버튼을 누른 뒤 (결과가 그려진 화면)
    o["axe-after"] = await axe(a.page).catch((e) => [
      { id: "axe-failed", impact: cut(e.message, 80), nodes: 0, targets: [] },
    ]);
  }
  await a.ctx.close();
  if (which === "chromium") {
    for (const theme of ["light", "dark"]) {
      const b = await open(route, { theme });
      o["axe-" + theme] = await axe(b.page);
      if (theme === "light") o.keyboard = await keyboard(b.page);
      await b.ctx.close();
    }
  }
  if (which !== "firefox") {
    const m = await open(route, { width: 360, height: 740 });
    o.mobile = await overflow(m.page);
    await fillAll(m.page);
    await clickAll(m.page, route);
    o["mobile-after"] = await overflow(m.page);
    await m.ctx.close();
  }
  // 결과 글은 따로 (<브라우저>-texts.json, 저장소에 넣지 않는다), 여기는 단계 이름과 해시·실패 표시만
  const outs = await outputs(route).catch((e) => [
    { step: "실패", text: `(시나리오 실패) ${cut(e.message, 200)}` },
  ]);
  texts[route] = outs;
  o.outputs = outs.map(({ step, text }) => ({
    step,
    hash: createHash("sha256").update(text).digest("hex").slice(0, 16),
    ...(/^\(시나리오 실패\)/.test(text) || step === "오류"
      ? { fail: cut(text, 300) }
      : {}),
    ...(text.endsWith("(8초 안에 멈추지 않음)") ? { unsettled: true } : {}),
  }));
  out.pages[route] = o;
  const bad = [...o.smoke.errors, ...o.smoke.console, ...o.smoke.missing];
  console.log(
    which,
    route,
    `clicked ${o.smoke.clicked}`,
    bad.length ? `ISSUES ${bad.length}` : "ok",
    o.smoke.external.length
      ? `ext ${[...new Set(o.smoke.external)].join(",")}`
      : "",
    o.smoke.leaks.length ? `leak ${[...new Set(o.smoke.leaks)].join(",")}` : "",
    o.mobile?.over || o["mobile-after"]?.over
      ? `overflow ${o.mobile.over}/${o["mobile-after"].over}`
      : "",
  );
}

// ── 테마 9개에서 글자색 대비: 글자 클래스 × 바탕 클래스를 캔버스에 겹쳐 그려 실제 sRGB 로 4.5:1 을 넘는지 ──
const THEMES = [
  "light",
  "dark",
  "cupcake",
  "nord",
  "corporate",
  "dracula",
  "night",
  "business",
];
// (text-accent 는 화면에서 쓰지 않는다. 쓰게 되면 여기에 넣는다)
const INKS = [
  "text-base-content",
  "text-base-content/60",
  "text-base-content/70",
  "text-success",
  "text-info",
  "text-warning",
  "text-error",
  "text-primary",
  "text-secondary",
  "link link-primary",
];
const GROUNDS = ["bg-base-100", "bg-base-200"];
async function themeContrast() {
  const page = await browser.newPage();
  await page.goto(base + "/");
  const res = {};
  for (const theme of THEMES) {
    res[theme] = await page.evaluate(
      ([theme, inks, grounds]) => {
        document.documentElement.dataset.theme = theme;
        const cv = document.createElement("canvas");
        cv.width = cv.height = 1;
        const g = cv.getContext("2d", { willReadFrequently: true });
        const px = (bg, fg) => {
          g.clearRect(0, 0, 1, 1);
          g.fillStyle = "#fff";
          g.fillRect(0, 0, 1, 1);
          g.fillStyle = bg;
          g.fillRect(0, 0, 1, 1);
          g.fillStyle = fg;
          g.fillRect(0, 0, 1, 1);
          return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const lum = ([r, gg, b]) => {
          const f = (c) => {
            c /= 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b);
        };
        const box = document.createElement("div");
        const span = document.createElement("span");
        span.textContent = "x";
        box.append(span);
        document.querySelector("main").append(box);
        const low = [];
        for (const gr of grounds)
          for (const ink of inks) {
            box.className = gr;
            span.className = ink;
            const bg = getComputedStyle(box).backgroundColor;
            const fg = getComputedStyle(span).color;
            const B = px(bg, "transparent"),
              F = px(bg, fg);
            const [l1, l2] = [lum(F), lum(B)].sort((a, b) => b - a);
            const ratio = (l1 + 0.05) / (l2 + 0.05);
            if (ratio < 4.5) low.push(`${ink} on ${gr} ${ratio.toFixed(2)}`);
          }
        box.remove();
        return low;
      },
      [theme, INKS, GROUNDS],
    );
  }
  await page.close();
  return res;
}
if (which === "chromium") out.themes = await themeContrast();

const queue = [...pages];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (queue.length)
      await check(queue.shift()).catch((e) => {
        console.log(which, "FAIL", e.message);
      });
  }),
);
out.pages = Object.fromEntries(
  Object.entries(out.pages).sort(([a], [b]) => a.localeCompare(b)),
);
fs.writeFileSync(
  path.join(outDir, `${which}.json`),
  JSON.stringify(out, null, 1) + "\n",
);
fs.writeFileSync(
  path.join(outDir, `${which}-texts.json`),
  JSON.stringify(
    Object.fromEntries(
      Object.entries(texts).sort(([a], [b]) => a.localeCompare(b)),
    ),
  ) + "\n",
);
await browser.close();
server.close();
