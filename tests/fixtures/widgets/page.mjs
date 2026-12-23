// 빌드한 사이트를 실제 브라우저로: 큰 입력칸(BigText — /xml·/diff)의 붙여 넣기·끌어 놓기·비우기·고치기, /emoji 이모지 격자의 화살표 키
// → <출력 폴더>/widgets-<브라우저>.json. 판정은 tests/unit/widgets.test.mjs (세 브라우저 모두 기대값과 같은지)
// node page.mjs <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as pw from "playwright";

const [root, outDir, which] = process.argv.slice(2);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".wasm": "application/wasm" };
const server = http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!fs.existsSync(p) && fs.existsSync(p + ".html")) p += ".html";
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] ?? "application/octet-stream" }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await pw[which].launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message.slice(0, 120)));
const out = { browser: which };
let step = "start";
for (const ev of ["unhandledRejection", "uncaughtException"]) process.on(ev, (e) => { out.failedAt = step; out.failure = String(e.message).split("\n")[0].slice(0, 160); out.errors = errors; fs.writeFileSync(path.join(outDir, `widgets-${which}.json`), JSON.stringify(out, null, 1) + "\n"); process.exit(1); });
const tool = async (slug) => {
  await page.goto(`${base}/${slug}`);
  await page.waitForFunction((s) => (localStorage.getItem("recent-tools") ?? "").includes(`"${s}"`), slug, { timeout: 15000 }).catch(() => {});
};

// 1만 2천 줄 XML (한도 1만 줄 넘음)
const BIG = "<r>\n" + Array.from({ length: 12000 }, (_, i) => `<i n="${i}"/>`).join("\n") + "\n</r>";
const state = (id) =>
  page.evaluate((id) => {
    const ta = document.getElementById(id);
    const sum = document.querySelector(`[data-big-for="${id}"]`);
    return { len: ta.value.length, start: ta.value.slice(0, 12), end: ta.value.slice(-8), textarea: ta.checkVisibility(), summary: sum ? sum.querySelector("p").textContent.trim() : null };
  }, id);
const put = (sel, v) => page.evaluate(([s, v]) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, [sel, v]);
// 붙여 넣기는 실제 키보드로: 도우미 textarea 에 넣고 Ctrl+C → 대상에 초점 → Ctrl+V (Firefox 는 스크립트로 만든 ClipboardEvent 의 clipboardData 를 비워 둬서
// 흉내 낸 이벤트로는 잴 수 없다). 막았는지(defaultPrevented)는 window 에서 마지막에 본다
const paste = async (sel, text, range) => {
  await page.evaluate((t) => {
    let h = document.getElementById("kb-helper");
    if (!h) {
      h = document.createElement("textarea");
      h.id = "kb-helper";
      h.style.cssText = "position:fixed;left:-9999px;top:0;width:10px;height:10px";
      document.body.append(h);
      window.addEventListener("paste", (e) => (window.lastPaste = { prevented: e.defaultPrevented, trusted: e.isTrusted }));
    }
    h.value = t;
    h.focus();
    h.select();
  }, text);
  await page.keyboard.press("ControlOrMeta+C");
  await page.evaluate(([s, r]) => { const e = document.querySelector(s); e.focus(); if (r) e.setSelectionRange(r[0], r[1]); }, [sel, range ?? null]);
  await page.evaluate(() => (window.lastPaste = null));
  await page.keyboard.press("ControlOrMeta+V");
  await page.waitForFunction(() => window.lastPaste, null, { timeout: 5000 }).catch(() => {});
  return page.evaluate(() => window.lastPaste);
};
// 끌어 놓기는 스크립트 DragEvent (Playwright 에는 바깥 파일을 끌어 오는 동작이 없다)
const drag = (sel, type, file) =>
  page.evaluate(([s, type, file]) => {
    const dt = new DataTransfer();
    if (file) dt.items.add(new File([file], "big.xml", { type: "application/xml" }));
    else dt.setData("text/plain", "글");
    const ev = new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true });
    document.querySelector(s).dispatchEvent(ev);
    return ev.defaultPrevented;
  }, [sel, type, file]);
const settle = () => page.waitForTimeout(400);

await tool("xml");
// 작은 글 붙여 넣기는 브라우저에 맡긴다 (막지 않음)
await put("#xml-in", "<a/>");
step = "smallPaste";
out.smallPaste = await paste("#xml-in", "<b/>", [4, 4]);
step = "smallPasteValue";
out.smallPasteValue = await page.evaluate(() => document.getElementById("xml-in").value);
// 고른 곳에 큰 글: 앞뒤는 남고 가운데만 바뀐다
await put("#xml-in", "HEAD|TAIL");
const t0 = Date.now();
step = "bigPaste";
out.bigPaste = await paste("#xml-in", BIG, [4, 5]);
await settle();
step = "splice";
out.splice = await state("xml-in");
step = "splicedRight";
out.splicedRight = await page.evaluate((n) => { const v = document.getElementById("xml-in").value; return v.startsWith("HEAD<r>\n") && v.endsWith("</r>TAIL") && v.length === n; }, 8 + BIG.length);
step = "pasteFast";
out.pasteFast = Date.now() - t0 < 5000;
// 요약 칸에 붙여 넣으면 통째로 바뀐다 (XML 로 맞아 결과도 나옴)
step = "summaryPaste0";
out.summaryPaste0 = await paste("[data-big-for=xml-in]", BIG);
await settle();
step = "summaryPaste";
out.summaryPaste = await state("xml-in");
step = "summaryPasteStats";
out.summaryPasteStats = (await page.locator("#xml-stats").innerText()).split("·").slice(0, 2).join("·").trim();
// 비우기 → 빈 입력칸
await page.locator("[data-big-for=xml-in]").getByRole("button", { name: "비우기" }).click();
await settle();
step = "cleared";
out.cleared = await state("xml-in");
// 파일을 입력칸에 끌어 놓기: dragover 는 파일일 때만 막고(그래야 놓을 수 있음), 글자 끌기는 브라우저에 맡긴다
step = "dragoverFiles";
out.dragoverFiles = await drag("#xml-in", "dragover", "x");
step = "dragoverText";
out.dragoverText = await drag("#xml-in", "dragover", null);
step = "dropPrevented";
out.dropPrevented = await drag("#xml-in", "drop", BIG.replace("<r>", "<f>").replace("</r>", "</f>"));
await page.waitForFunction(() => document.querySelector("[data-big-for=xml-in]"), null, { timeout: 10000 }).catch(() => {});
await settle();
step = "dropped";
out.dropped = await state("xml-in");
// 요약 칸에 파일 놓기도
step = "summaryDropPrevented";
out.summaryDropPrevented = await drag("[data-big-for=xml-in]", "drop", BIG);
await settle();
step = "summaryDropped";
out.summaryDropped = await state("xml-in");
// 고치기 → 입력칸 보임, 한도 밑으로 줄이면 풀리고 다시 크게 하면 다시 요약
await page.locator("[data-big-for=xml-in]").getByRole("button", { name: "입력칸에서 고치기 (느릴 수 있음)" }).click();
await settle();
step = "forced";
out.forced = await state("xml-in");
await put("#xml-in", "<small/>");
await settle();
step = "shrunk";
out.shrunk = await state("xml-in");
await put("#xml-in", BIG);
await settle();
step = "bigAgain";
out.bigAgain = await state("xml-in");
// 요약 칸은 Tab 으로 닿는다 (붙여 넣으려면 초점이 있어야)
step = "summaryFocusable";
out.summaryFocusable = await page.evaluate(() => document.querySelector("[data-big-for=xml-in]").tabIndex === 0);

// /diff: bind 가 아니라 onvalue 로 값을 받는 쪽도 (왼쪽에 큰 글 붙여 넣기 → 요약, 차이 계산)
await tool("diff");
// 예시 글이 들어 있어 전부 고른 자리에 붙여 넣는다
step = "diffPaste";
out.diffPaste = await paste("#left", BIG, [0, 1e9]);
await put("#right", BIG.replace('<i n="5"/>', '<i n="five"/>'));
await page.waitForFunction(() => /\+1/.test(document.querySelector(".diff-stat")?.textContent ?? ""), null, { timeout: 15000 }).catch(() => {});
step = "diffLeft";
out.diffLeft = await state("left");
step = "diffStat";
out.diffStat = (await page.locator(".diff-stat").first().innerText().catch(() => "")).trim();

// /emoji: 격자는 Tab 이 한 번 멈추고 안에서는 화살표·Home·End, Enter 로 고름
await tool("emoji");
await page.waitForSelector("#emoji-grid button");
const cur = () => page.evaluate(() => { const b = [...document.querySelectorAll("#emoji-grid button")]; return b.indexOf(document.activeElement); });
const perRow = await page.evaluate(() => { const b = [...document.querySelectorAll("#emoji-grid button")]; return b.filter((x) => x.offsetTop === b[0].offsetTop).length; });
step = "emojiTotal";
out.emojiTotal = await page.locator("#emoji-grid button").count();
step = "emojiTabStops";
out.emojiTabStops = await page.locator('#emoji-grid button[tabindex="0"]').count();
await page.locator("#emoji-grid button").first().focus();
const moves = [];
for (const k of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowLeft", "ArrowLeft", "End", "ArrowRight", "ArrowDown", "Home", "ArrowUp"]) {
  await page.keyboard.press(k);
  moves.push(await cur());
}
step = "emojiPerRow";
out.emojiPerRow = perRow;
step = "emojiMoves";
out.emojiMoves = moves;
// Tab 으로 나갔다 들어오면 마지막 자리로
await page.keyboard.press("End");
await page.keyboard.press("Shift+Tab");
step = "emojiLeft";
out.emojiLeft = await cur();
await page.keyboard.press("Tab");
step = "emojiBack";
out.emojiBack = (await cur()) === out.emojiTotal - 1;
// Enter 로 고르기 → 글자 정보
await page.keyboard.press("Home");
const label = await page.evaluate(() => document.activeElement.getAttribute("aria-label"));
await page.keyboard.press("Enter");
await settle();
step = "emojiPicked";
out.emojiPicked = { label, shown: (await page.locator("#emoji-shown").innerText()).trim(), name: (await page.locator("#emoji-shown + div p").first().innerText()).trim() };
// 앞 240개만 그리고 「더 보기」로 더, 찾는 말을 바꾸면 다시 240개부터
step = "emojiMore";
out.emojiMore = { label: (await page.locator("#emoji-more").innerText()).trim() };
await page.locator("#emoji-more").click();
await settle();
out.emojiMore.after = await page.locator("#emoji-grid button").count();
out.emojiMore.label2 = (await page.locator("#emoji-more").innerText()).trim();
// 단추가 없어질 때까지 눌러 모두
out.emojiMore.clicks = 1;
while ((await page.locator("#emoji-more").count()) && out.emojiMore.clicks < 10) {
  await page.locator("#emoji-more").click();
  out.emojiMore.clicks++;
}
await settle();
out.emojiMore.all = await page.locator("#emoji-grid button").count();
out.emojiMore.gone = await page.locator("#emoji-more").count();
await page.locator("#emoji-q").fill("ㅇ");
await settle();
await page.locator("#emoji-q").fill("");
await settle();
out.emojiMore.reset = await page.locator("#emoji-grid button").count();
// /md-to-pdf: 2만 글자 넘는 문서는 미리보기를 입력이 멈춘 뒤에 (글자마다 전체를 다시 그리지 않게), 바로 「HTML 저장」해도 마지막 글이 들어간다
step = "mdDelay";
await tool("md-to-pdf");
await page.waitForFunction(() => document.querySelector("iframe")?.contentDocument?.body?.childElementCount > 0, null, { timeout: 15000 });
const frameText = () => page.evaluate(() => document.querySelector("iframe").contentDocument.body.textContent);
const LONG = Array.from({ length: 1500 }, (_, i) => `- 항목 ${i} **굵게**`).join("\n");
out.mdDelay = { chars: LONG.length };
await put("textarea.md-source", "# 짧은 글 끝-1");
await page.waitForTimeout(50);
out.mdDelay.shortNow = (await frameText()).includes("짧은 글 끝-1");
await put("textarea.md-source", LONG + "\n\n긴 글 끝-2");
await page.waitForTimeout(50);
out.mdDelay.longNow = (await frameText()).includes("긴 글 끝-2");
await page.waitForTimeout(600);
out.mdDelay.longLater = (await frameText()).includes("긴 글 끝-2");
// 타이핑 직후(미리보기가 아직 예전 글) 바로 저장
await put("textarea.md-source", LONG + "\n\n긴 글 끝-3");
out.mdDelay.beforeSave = (await frameText()).includes("긴 글 끝-3");
const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "HTML 저장", exact: true }).click()]);
const saved = fs.readFileSync(await dl.path(), "utf8");
out.mdDelay.saved = { last: saved.includes("긴 글 끝-3"), stale: saved.includes("긴 글 끝-2") };
step = "errors";
out.errors = errors;
fs.writeFileSync(path.join(outDir, `widgets-${which}.json`), JSON.stringify(out, null, 1) + "\n");
await browser.close();
server.close();
