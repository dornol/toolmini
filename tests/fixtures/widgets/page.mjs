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
// /jvm-flags: 붙여 넣은 글의 컨테이너 한도(docker run --memory · K8s limits)를 칸에 채우고, 힙·GC 를 실제 JVM 규칙대로. 칸을 고치면 다시 계산
step = "jvmMem";
await tool("jvm-flags");
const heapText = async () => (await page.locator("#jvm-heap").innerText()).replace(/\s+/g, " ");
await page.getByRole("button", { name: "예시: Dockerfile" }).click();
await settle();
out.jvmMem = { sample: [await page.locator("#jvm-mem").inputValue(), await page.locator("#jvm-cpus").inputValue()], sampleHeap: await heapText() };
await put("textarea[aria-label='JVM 옵션']", "docker run --memory=128m --cpus=2 -e JAVA_OPTS='-XX:MaxRAMPercentage=75.0' app");
await settle();
out.jvmMem.small = [await page.locator("#jvm-mem").inputValue(), await heapText(), (await page.getByRole("list", { name: "컨테이너 메모리 점검" }).innerText()).includes("MaxRAMPercentage 가 듣지 않는다")];
await page.locator("#jvm-mem").fill("2Gi");
await settle();
out.jvmMem.typed = await heapText();
const budgetTotal = async () => (await page.locator("#jvm-budget tbody tr:last-child").innerText()).replace(/\s+/g, " ");
out.jvmMem.budget = [await budgetTotal(), (await page.getByRole("list", { name: "컨테이너 메모리 점검" }).innerText()).includes("OOMKilled")];
await page.locator("#jvm-threads").fill("50");
await page.locator("#jvm-meta").fill("100");
await settle();
out.jvmMem.budget2 = await budgetTotal();
await put("textarea[aria-label='JVM 옵션']", "resources:\n  limits:\n    memory: 4Gi\n    cpu: 500m\nvalue: \"-XX:+UseG1GC -Xmx3g\"");
await settle();
out.jvmMem.k8s = [await page.locator("#jvm-mem").inputValue(), await page.locator("#jvm-cpus").inputValue(), await heapText()];
// /jvm-flags → /docker?tab=jvm: 링크로 JVM 메모리 탭이 바로 열리고(Paketo 계산이 보임), 탭을 누르면 주소의 ?tab= 이 따라간다
step = "dockerTab";
await page.getByRole("link", { name: "Docker · 컨테이너의 JVM 메모리" }).click();
await page.waitForURL(/\/docker\/?\?tab=jvm$/, { timeout: 10000 }).catch(() => {});
await settle();
out.dockerTab = { url: new URL(page.url()).pathname + new URL(page.url()).search, selected: await page.locator("[role=tab][aria-selected=true]").innerText(), paketo: await page.locator("#jvm-paketo").isVisible() };
await page.getByRole("tab", { name: "docker stats" }).click();
out.dockerTab.afterClick = new URL(page.url()).search;
await page.getByRole("tab", { name: "run ↔ compose" }).click();
out.dockerTab.first = new URL(page.url()).search;
// ?tab= 로 여는 탭 (url-tab.svelte.ts): 두째 탭 이름으로 열면 처음과 다른 탭이 골라지고, 처음 탭을 누르면 주소에서 ?tab= 이 빠진다
step = "urlTabs";
// applog·hwp 도 같은 도우미를 쓰지만 탭이 입력(로그·파일)이 들어온 뒤에만 보여 여기서는 뺀다
const URL_TABS = { aes: "openssl", codegen: "ddl", curl: "verbose", diff: "json", dmp: "text", dns: "email", epub: "view", http: "headers", "image-edit": "convert", ip: "contains", jasypt: "file", json: "jq", jwt: "sign", nginx: "read", "password-hash": "verify", qr: "barcode", "spring-config": "multi", ssh: "slog", stacktrace: "dump", text: "length", trending: "hf", url: "parse", xml: "json", bytes: "int", hash: "file", base64: "decode", uuid: "v7", keypair: "pq" };
const selectedTab = () => page.locator("[role=tablist]").first().locator("[role=tab][aria-selected=true]").innerText();
out.urlTabs = {};
for (const [slug, key] of Object.entries(URL_TABS)) {
  await page.goto(`${base}/${slug}/`);
  await settle();
  const first = await selectedTab().catch(() => null);
  await page.goto(`${base}/${slug}/?tab=${key}`);
  await settle();
  const opened = await selectedTab().catch(() => null);
  if (first) await page.locator("[role=tablist]").first().getByRole("tab", { name: first, exact: true }).click();
  await settle();
  out.urlTabs[slug] = { differs: !!first && !!opened && first !== opened, back: new URL(page.url()).search };
}
// 탭 주소를 urlTab 한 곳에서만 다루게 바꾼 뒤에도: 다른 탭을 누르면 ?tab= 이 적히고, ?tab=view 로 열면 EPUB 뷰어를 만들고,
// ?tab=jq 로 열면 손대지 않은 예제를 jq 용 예시 데이터로 바꾼다 (/json 의 setTab 이 하던 일)
step = "tabExtras";
out.tabExtras = {};
for (const [slug, name] of [["curl", "curl -v 출력 분석"], ["nginx", "설정 읽기 · 요청 따라가기"], ["http", "CORS 점검"]]) {
  await page.goto(`${base}/${slug}/`);
  await settle();
  await page.locator("[role=tablist]").first().getByRole("tab", { name, exact: true }).click().catch(() => {});
  await settle();
  out.tabExtras[slug] = new URL(page.url()).search;
}
await page.goto(`${base}/epub/?tab=view`);
await settle();
out.tabExtras.epubIframe = await page.locator('iframe[title="EPUB 보기"]').count();
await page.goto(`${base}/json/?tab=jq`);
await settle();
out.tabExtras.jsonInput = await page.locator("#json-input").inputValue().catch(() => null);
// 예전 주소 /keypair/?type=pq (와 그리로 보내는 /pq-keypair)도 양자내성 탭으로 열고, 주소는 ?tab=pq 로 바꾼다
step = "keypairLegacy";
await page.goto(`${base}/keypair/?type=pq`);
await settle();
out.keypairLegacy = { selected: await selectedTab(), search: new URL(page.url()).search };
await page.goto(`${base}/pq-keypair/`);
await page.waitForURL(/\/keypair\//, { timeout: 10000 }).catch(() => {});
await settle();
out.keypairLegacy.redirect = { selected: await selectedTab(), search: new URL(page.url()).search };
// /jwt 서명: 암호 걸린 개인 키(OpenSSL scrypt)를 넣으면 키 비밀번호 칸이 나오고, 틀리면 알리고, 맞으면 ES256 토큰
step = "jwtEnc";
await page.goto(`${base}/jwt/?tab=sign`);
await settle();
await page.locator("#sign-alg").selectOption("ES256");
await put("textarea#sign-key", fs.readFileSync("p256-scrypt.pem", "utf8"));
await settle();
out.jwtEnc = { noPw: await page.locator("#sign-error").innerText(), pwField: await page.locator("#sign-key-pw").isVisible() };
await page.locator("#sign-key-pw").fill("nope");
await page.waitForFunction(() => /틀렸습니다/.test(document.querySelector("#sign-error")?.textContent ?? ""), null, { timeout: 15000 }).catch(() => {});
out.jwtEnc.wrong = await page.locator("#sign-error").innerText().catch(() => null);
await page.locator("#sign-key-pw").fill("test-pass-1");
await page.locator("#signed-token").waitFor({ timeout: 15000 }).catch(() => {});
const tok = await page.locator("#signed-token").innerText().catch(() => "");
out.jwtEnc.token = { parts: tok.split(".").length, header: tok ? JSON.parse(Buffer.from(tok.split(".")[0], "base64url").toString()) : null };
// /jwt 서명 탭: ssh-keygen 이 만든 암호 걸린 OpenSSH 키(id_ed25519, chacha20-poly1305)로 EdDSA 서명 → 토큰은 widgets.test 가 .pub 의 키로 검증
step = "jwtOpenSsh";
await page.locator("#sign-alg").selectOption("EdDSA");
await put("textarea#sign-key", fs.readFileSync("ed25519-chacha20-poly1305.key", "utf8"));
await page.locator("#sign-key-pw").waitFor({ timeout: 10000 }).catch(() => {});
// 앞 단계(jwtEnc)에서 넣은 비밀번호가 남아 있으므로 비운다
await page.locator("#sign-key-pw").fill("");
await page.waitForFunction(() => /비밀번호를 넣으세요/.test(document.querySelector("#sign-error")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
out.jwtOpenSsh = { noPw: await page.locator("#sign-error").innerText().catch(() => null) };
await page.locator("#sign-key-pw").fill("test-pass-1");
await page.waitForFunction(() => document.querySelector("#signed-token")?.textContent?.split(".")[0] && JSON.parse(atob(document.querySelector("#signed-token").textContent.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))).alg === "EdDSA", null, { timeout: 20000 }).catch(() => {});
out.jwtOpenSsh.token = (await page.locator("#signed-token").innerText().catch(() => "")).trim();
// 디코드 탭에서 그 토큰을 .pub 한 줄로 검증: 맞는 키면 일치, 다른 키(rsa .pub)면 서명 종류가 달라 일치가 아님
await page.goto(`${base}/jwt/`);
await settle();
await put("#tok", out.jwtOpenSsh.token);
await put("#verify-key", fs.readFileSync("ed25519-chacha20-poly1305.pub", "utf8"));
await page.waitForFunction(() => /서명 일치|불일치|오류|없습니다/.test(document.querySelector("#verify-result")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
out.jwtOpenSsh.verifyPub = (await page.locator("#verify-result").innerText().catch(() => "")).trim().split("\n")[0];
await put("#verify-key", fs.readFileSync("rsa-aes256-ctr.pub", "utf8"));
await page.waitForTimeout(300);
out.jwtOpenSsh.verifyOther = (await page.locator("#verify-result").innerText().catch(() => "")).trim().split("\n")[0];
await page.goto(`${base}/jwt/?tab=sign`);
await settle();
// /jwt 서명 탭: PuTTY .ppk (암호 걸린 v3 Argon2id) → 비밀번호 칸, 틀리면 알리고, 맞으면 토큰 (검증은 시험에서 같은 키의 .pub 로)
step = "jwtPpk";
await page.locator("#sign-alg").selectOption("EdDSA");
await put("textarea#sign-key", fs.readFileSync("default.ppk", "utf8"));
await page.locator("#sign-key-pw").waitFor({ timeout: 10000 }).catch(() => {});
await page.locator("#sign-key-pw").fill("wrong-pass");
await page.waitForFunction(() => /틀렸습니다/.test(document.querySelector("#sign-error")?.textContent ?? ""), null, { timeout: 20000 }).catch(() => {});
out.jwtPpk = { wrongPw: await page.locator("#sign-error").innerText().catch(() => null) };
await page.locator("#sign-key-pw").fill("test-pass-1");
await page.waitForFunction(() => (document.querySelector("#signed-token")?.textContent ?? "").split(".").length === 3, null, { timeout: 20000 }).catch(() => {});
out.jwtPpk.token = (await page.locator("#signed-token").innerText().catch(() => "")).trim();
await page.locator("#sign-key-pw").fill("");
await page.goto(`${base}/jwt/?tab=sign`);
await settle();
// /ssh 키 탭: 암호 걸린 PKCS#8 (OpenSSL 기본, Ed25519) → 비밀번호 칸, 틀리면 알리고, 맞으면 ssh-keygen 과 같은 지문
step = "sshEnc";
await page.goto(`${base}/ssh/?tab=key`);
await settle();
await put('textarea[aria-label="SSH 키"]', fs.readFileSync("ed25519-default.pem", "utf8"));
await settle();
const fpCell = () => page.locator("#priv-h").locator("xpath=..").locator("tr", { hasText: "지문" }).locator("td");
out.sshEnc = { pwField: await page.locator("#ssh-key-pw").isVisible(), fpBefore: await fpCell().count() };
await page.locator("#ssh-key-pw").fill("nope");
await page.locator("#ssh-key-pw-error").waitFor({ timeout: 15000 }).catch(() => {});
out.sshEnc.wrong = await page.locator("#ssh-key-pw-error").innerText().catch(() => null);
await page.locator("#ssh-key-pw").fill("test-pass-1");
await fpCell().first().waitFor({ timeout: 15000 }).catch(() => {});
out.sshEnc.fp = ((await fpCell().first().innerText().catch(() => "")).match(/SHA256:\S+/) ?? [null])[0];
out.sshEnc.format = await page.locator("#priv-h").locator("xpath=..").locator("tr", { hasText: "형식" }).locator("td").innerText().catch(() => null);
// /ssh 키 탭: 암호 걸린 OpenSSH 키(ssh-keygen, chacha20-poly1305) → 비밀번호 칸, 틀리면 알리고, 맞으면 "맞습니다"와 암호 안의 주석
step = "sshOpenssh";
await page.goto(`${base}/ssh/?tab=key`);
await settle();
await put('textarea[aria-label="SSH 키"]', fs.readFileSync("ed25519-chacha20-poly1305.key", "utf8"));
await settle();
const row = (h) => page.locator("#priv-h").locator("xpath=..").locator("tr", { hasText: h }).locator("td");
out.sshOpenssh = { pwField: await page.locator("#ssh-key-pw").isVisible(), commentBefore: await row("주석").count() };
await page.locator("#ssh-key-pw").fill("nope");
await page.locator("#ssh-key-pw-error").waitFor({ timeout: 15000 }).catch(() => {});
out.sshOpenssh.wrong = await page.locator("#ssh-key-pw-error").innerText().catch(() => null);
await page.locator("#ssh-key-pw").fill("test-pass-1");
await page.locator("#ssh-key-pw-ok").waitFor({ timeout: 15000 }).catch(() => {});
out.sshOpenssh.ok = await page.locator("#ssh-key-pw-ok").innerText().catch(() => null);
out.sshOpenssh.comment = await row("주석").innerText().catch(() => null);
out.sshOpenssh.format = await row("형식").innerText().catch(() => null);
// /keystore "PEM 에서 추가": OpenSSL scrypt 로 암호를 건 P-256 키 + 짝 맞는 인증서. 틀린 비밀번호는 알리고, 맞으면 항목이 생긴다
step = "keystoreScrypt";
await page.goto(`${base}/keystore/`);
await settle();
await page.getByRole("tab", { name: "PEM 에서 추가" }).click();
await put('textarea[placeholder^="-----BEGIN PRIVATE KEY-----"]', fs.readFileSync("p256-scrypt.pem", "utf8") + fs.readFileSync("p256.crt", "utf8"));
const ksPw = page.locator('label:has-text("키 비밀번호 (암호화된 키만)") input');
await ksPw.fill("nope");
await page.getByRole("button", { name: "추가", exact: true }).click();
await settle();
out.keystoreScrypt = { wrong: await page.locator('#add-h ~ [role="alert"], section[aria-labelledby="add-h"] [role="alert"]').first().innerText().catch(() => null) };
await ksPw.fill("test-pass-1");
await page.getByRole("button", { name: "추가", exact: true }).click();
await settle();
out.keystoreScrypt.ok = await page.locator('section[aria-labelledby="add-h"] [role="status"]').first().innerText().catch(() => null);
out.keystoreScrypt.alias = await page.locator('input[aria-label="1번째 항목 별칭"]').inputValue().catch(() => null);
// /ssh 키 탭: PuTTY .ppk. 암호 걸린 것(puttygen 기본 Argon2id 8MB)은 비밀번호로 MAC 확인, 암호 없는 것은 주석을 고치면 바로 MAC 오류
step = "sshPpk";
await page.goto(`${base}/ssh/?tab=key`);
await settle();
await put('textarea[aria-label="SSH 키"]', fs.readFileSync("default.ppk", "utf8"));
await settle();
out.sshPpk = { pwField: await page.locator("#ssh-key-pw").isVisible() };
await page.locator("#ssh-key-pw").fill("nope");
await page.locator("#ssh-key-pw-error").waitFor({ timeout: 20000 }).catch(() => {});
out.sshPpk.wrong = await page.locator("#ssh-key-pw-error").innerText().catch(() => null);
await page.locator("#ssh-key-pw").fill("test-pass-1");
await page.locator("#ssh-key-pw-ok").waitFor({ timeout: 20000 }).catch(() => {});
out.sshPpk.ok = await page.locator("#ssh-key-pw-ok").innerText().catch(() => null);
// 풀린 .ppk → OpenSSH 형식 내려받기: 파일 이름과 내용 (unit 쪽에서 다시 읽어 공개키 비교)
const ppkDl = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.locator("#ssh-ppk-convert button").click()]).then(([d]) => d).catch(() => null);
out.sshPpk.download = ppkDl ? { name: ppkDl.suggestedFilename(), text: fs.readFileSync(await ppkDl.path(), "utf8") } : null;
const plainPpk = fs.readFileSync("ed25519-v3-plain.ppk", "utf8");
await put('textarea[aria-label="SSH 키"]', plainPpk);
await page.getByText("Private-MAC 확인: 파일이 온전함").waitFor({ timeout: 15000 }).catch(() => {});
out.sshPpk.plainOk = await page.getByText("Private-MAC 확인: 파일이 온전함").count();
out.sshPpk.plainPwField = await page.locator("#ssh-key-pw").count();
await put('textarea[aria-label="SSH 키"]', plainPpk.replace("Comment: fixture-ed25519-v3-plain", "Comment: edited"));
await page.getByText("Private-MAC 이 맞지 않음").waitFor({ timeout: 15000 }).catch(() => {});
out.sshPpk.tampered = await page.getByText("Private-MAC 이 맞지 않음").count();
// /x509: 인증서와 함께 넣은 개인 키의 짝. 맞는 키 → ✓, 다른 키 → ✗, 암호 걸린 키(scrypt) → 비밀번호를 넣으면 ✓
step = "x509Key";
await page.goto(`${base}/x509/`);
await settle();
const crt = fs.readFileSync("p256.crt", "utf8");
const km = async (text, pw) => {
	await put("#x509-input", text);
	if (pw !== undefined) await page.locator("#x509-key-pw").fill(pw);
	await page.waitForFunction(() => /짝이 맞|짝이 맞지 않|비밀번호/.test(document.querySelector("#x509-keymatch")?.innerText ?? ""), null, { timeout: 15000 }).catch(() => {});
	await settle();
	return (await page.locator("#x509-keymatch p").allInnerTexts()).join(" / ");
};
out.x509Key = {
	ok: await km(fs.readFileSync("p256.pem", "utf8") + crt),
	bad: await km(fs.readFileSync("rsa.pem", "utf8") + crt),
	encNoPw: await km(fs.readFileSync("p256-scrypt.pem", "utf8") + crt)
};
out.x509Key.encOk = await km(fs.readFileSync("p256-scrypt.pem", "utf8") + crt, "test-pass-1");
out.x509Key.csr = await km(fs.readFileSync("leaf.key", "utf8") + fs.readFileSync("leaf.csr", "utf8") + fs.readFileSync("int.crt", "utf8"));
out.x509Key.certCards = await page.locator("#chain").count();
// /x509: PEM 없는 openssl x509 -text 출력 → 글로 적힌 항목 카드 + 「PEM 이 있어야」 안내. 인증서 체인 카드는 없음
step = "x509Text";
await put("#x509-input", fs.readFileSync("x509text-ec-leaf.txt", "utf8"));
await page.locator(".text-dump").first().waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.x509Text = {
	cards: await page.locator(".text-dump").count(),
	subject: await page.locator(".text-dump .text-subject").innerText().catch(() => null),
	sans: await page.locator(".text-dump .text-sans").innerText().catch(() => null),
	status: await page.locator(".text-dump .text-status").count(),
	notice: (await page.locator(".notice").allInnerTexts()).some((n) => /openssl -text 출력이라/.test(n)),
	chain: await page.locator("#chain").count()
};
// /keystore: keytool -list -v 출력(한국어) → 항목 표 (별칭·종류·주체·만료 배지·지문), JDK 25 한국어의 멈춘 출력 → 영어로 다시 찍으라는 안내
step = "keytoolText";
await page.goto(`${base}/keystore/`);
await settle();
await put("#keytool-text", fs.readFileSync("21-ko-j21-jks.v.txt", "utf8"));
await page.locator("#keytool-table tbody tr").first().waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.keytoolText = {
	summary: await page.locator(".keytool-summary").innerText().catch(() => null),
	rows: await page.locator("#keytool-table tbody tr").evaluateAll((rs) => rs.map((r) => [...r.querySelectorAll("td")].map((td) => td.innerText.trim()))),
	notices: await page.locator(".keytool-notice").count()
};
await put("#keytool-text", fs.readFileSync("25-ko-j25-jks.v.txt", "utf8"));
await page.locator(".keytool-notice").first().waitFor({ timeout: 15000 }).catch(() => {});
out.keytoolText.bug = (await page.locator(".keytool-notice").allInnerTexts()).join(" / ");
// /gclog: jstat -gcutil -t 출력 → GC 로그 대신 jstat 요약 (횟수 칸, 첫 판정, Old 그래프)
step = "jstat";
await page.goto(`${base}/gclog/`);
await settle();
await put("#gc-input", fs.readFileSync("jstat-21-Parallel-leak.txt", "utf8"));
await page.locator("#jstat").waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.jstat = {
	meta: await page.locator("#jstat-meta").innerText().catch(() => null),
	tiles: await page.locator("#jstat-tiles .stat-tile").allInnerTexts(),
	hint: await page.locator(".jstat-hint").first().innerText().catch(() => null),
	chart: await page.locator("#jstat svg").count(),
	gcSummary: await page.locator("#sum-h").count()
};
// /gclog: jcmd GC.heap_info → 세대별 표, Old 경고
step = "heapInfo";
await page.goto(`${base}/gclog/`);
await settle();
await put("#gc-input", fs.readFileSync("heapinfo-21-Serial-leak.txt", "utf8"));
await page.locator("#heapinfo").waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.heapInfo = {
	meta: await page.locator("#heap-meta").innerText().catch(() => null),
	gens: await page.locator("#heap-gens tbody tr td:first-child").allInnerTexts(),
	hint: await page.locator(".heap-hint").first().innerText().catch(() => null),
	jstat: await page.locator("#jstat").count()
};
// /server-tools 메모리 탭: free -k → 짐작한 단위 KiB, 칸들, 단위를 MiB 로 고르면 전체가 1024배
step = "freeMem";
await page.goto(`${base}/server-tools/?tab=mem`);
await settle();
await put("#mem-in", fs.readFileSync("free-ubuntu-20.04-k.txt", "utf8"));
await page.locator("#mem-tiles").waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.freeMem = {
	unit: await page.locator("#mem-unit option:checked").innerText().catch(() => null),
	tiles: await page.locator("#mem-tiles > div").allInnerTexts(),
	hints: await page.locator(".mem-hint strong").allInnerTexts()
};
await page.locator("#mem-unit").selectOption("M").catch(() => {});
await settle();
out.freeMem.totalAsMiB = await page.locator("#mem-tiles > div").first().innerText().catch(() => null);
// /server-tools 디스크 탭: df -hT → 첫 알림(오류), 표의 마운트 열, 흐린(가짜) 줄 수
step = "df";
await page.goto(`${base}/server-tools/?tab=disk`);
await settle();
await put("#disk-in", fs.readFileSync("df-debian-hT.txt", "utf8"));
await page.locator("#disk-table").waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.df = {
	hints: await page.locator(".disk-hint strong").allInnerTexts(),
	mounts: await page.locator("#disk-table tbody tr td:first-child").allInnerTexts(),
	dim: await page.locator("#disk-table tbody tr.opacity-50").count()
};
// /server-tools 한도 탭: dash ulimit -a + -aH → 알림 제목, 표의 열린 파일 줄, 하드 칸
step = "ulimit";
await page.goto(`${base}/server-tools/?tab=limits`);
await settle();
await put("#lim-in", fs.readFileSync("dash.ulimit-a.txt", "utf8"));
await put("#lim-hard", fs.readFileSync("dash.ulimit-aH.txt", "utf8"));
await page.locator("#lim-table").waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.ulimit = {
	hints: await page.locator(".lim-hint strong").allInnerTexts(),
	rows: await page.locator("#lim-table tbody tr").allInnerTexts()
};
// /server-tools 소켓 탭: ss -tanp → 상태 타일, CLOSE_WAIT 안내, 포트 표
step = "sockets";
await page.goto(`${base}/server-tools/`);
await settle();
await page.getByRole("tab", { name: "소켓 (ss·netstat)" }).click();
await settle();
await put("#sock-in", fs.readFileSync("sockets-rocky.txt", "utf8"));
await settle();
out.sockets = {
	tiles: await page.locator("#sock-tiles dt").allInnerTexts(),
	hints: await page.locator(".sock-hint strong").allInnerTexts(),
	ports: await page.locator("#sock-ports tbody tr td:first-child").allInnerTexts(),
	meta: await page.locator("#sock-meta").innerText().catch(() => null)
};
// /server-tools OOM 탭: dmesg -T → 죽은 프로세스·한도 타일, 알림, Tasks state 표
step = "oom";
await page.goto(`${base}/server-tools/`);
await settle();
await page.getByRole("tab", { name: "OOM (dmesg)" }).click();
await settle();
await put("#oom-in", fs.readFileSync("oom-java.txt", "utf8"));
await settle();
out.oom = {
	tiles: (await page.locator("#oom-tiles > div").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()),
	hints: await page.locator(".oom-hint strong").allInnerTexts(),
	tasks: (await page.locator("#oom-tasks tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()),
	meta: await page.locator("#oom-meta").innerText().catch(() => null)
};
// /server-tools 서비스 상태 탭: systemctl status 둘 → 알림, 유닛 표
step = "svc";
await page.goto(`${base}/server-tools/`);
await settle();
await page.getByRole("tab", { name: "서비스 상태 (systemctl)" }).click();
await settle();
await put("#svc-in", fs.readFileSync("svc-many.txt", "utf8"));
await settle();
out.svc = {
	hints: await page.locator(".svc-hint strong").allInnerTexts(),
	rows: (await page.locator("#svc-table tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()),
	failed: await page.locator("#svc-table tbody tr.text-error").count()
};
// /docker 컨테이너 상태 탭: docker inspect 열넷 → 알림, 표 (OOM 줄이 붉음)
step = "dockerps";
await page.goto(`${base}/docker/?tab=ps`);
await settle();
await put("#ps-in", fs.readFileSync("docker-inspect.json", "utf8"));
await settle();
out.dockerps = {
	hints: await page.locator(".ps-hint strong").allInnerTexts(),
	rows: (await page.locator("#ps-table tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()),
	red: (await page.locator("#ps-table tbody tr.text-error td:first-child").allInnerTexts()).sort(),
	meta: await page.locator("#ps-meta").innerText().catch(() => null),
	// 알림이 말하는 서버 도구 탭은 그 탭 주소로 가는 링크
	tabLinks: [...new Set(await page.locator(".ps-hint a.tab-link").evaluateAll((as) => as.map((a) => `${a.textContent} → ${new URL(a.href).pathname}${new URL(a.href).search}`)))]
};
// /server-tools 열린 파일 탭: lsof -nP -p → 알림, 프로세스 표, 지운 파일 표
step = "lsof";
await page.goto(`${base}/server-tools/?tab=lsof`);
await settle();
await put("#lsof-in", fs.readFileSync("lsof-rocky.txt", "utf8"));
await settle();
out.lsof = {
	hints: await page.locator(".lsof-hint strong").allInnerTexts(),
	procs: (await page.locator("#lsof-procs tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()),
	deleted: (await page.locator("#lsof-deleted tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim())
};
// /nginx 만들기 (공용 ProxyForm) 와 /apache·/traefik·/caddy·/haproxy·/envoy: 기본값 설정, 배치·WebSocket 방식을 바꾸면 따라 바뀜
step = "proxyform";
await page.goto(`${base}/nginx/`);
await settle();
out.nginxmake = { conf: await page.locator('pre[aria-label="nginx 설정"]').innerText() };
await page.locator("textarea").first().fill("app1:8080\napp2:8080");
await settle();
out.nginxmake.multi = await page.locator('pre[aria-label="nginx 설정"]').innerText();
await page.goto(`${base}/apache/`);
await settle();
out.apache = { conf: await page.locator("#ap-conf").innerText(), head: await page.locator("#out-h").innerText() };
await page.selectOption("#ap-layout", "rhel");
await page.getByLabel("WebSocket (STOMP·SockJS)").check();
await settle();
await page.selectOption("#ap-ws", { label: "2.4.46 이하 (mod_proxy_wstunnel)" });
await settle();
out.apache.rhelOld = { conf: await page.locator("#ap-conf").innerText(), head: await page.locator("#out-h").innerText(), checks: await page.locator(".ap-check").allInnerTexts() };
// /traefik: 기본값(라벨 방식) 세 파일, 파일 방식·백엔드 둘·least_conn·3.0~3.6 으로 바꾸면 따라 바뀜
await page.goto(`${base}/traefik/`);
await settle();
const trFiles = async () => ({ compose: await page.locator("#tr-compose").innerText(), static: await page.locator("#tr-static").innerText(), dynamic: await page.locator("#tr-dynamic").innerText(), checks: await page.locator(".tr-check").allInnerTexts() });
out.traefik = { def: await trFiles() };
await page.selectOption("#tr-provider", "file");
await page.selectOption("#tr-ver", { label: "3.0 ~ 3.6" });
await page.locator("textarea").first().fill("app1:8080 weight=2\napp2:8080");
await settle();
await page.getByLabel("나누는 방식").selectOption("least_conn");
await settle();
out.traefik.file = await trFiles();
// /caddy: 기본값 Caddyfile, 백엔드 둘(weight)·헬스체크 경로·SPA 로 바꾸면 따라 바뀜
await page.goto(`${base}/caddy/`);
await settle();
const cdOut = async () => ({ conf: await page.locator("#cd-conf").innerText(), checks: await page.locator(".cd-check").allInnerTexts() });
out.caddy = { def: await cdOut() };
await page.locator("textarea").first().fill("app1:8080 weight=2\napp2:8080");
await settle();
await page.locator("#px-health").fill("/healthz");
await page.getByLabel("구성").selectOption("spa");
await settle();
out.caddy.multi = await cdOut();
// /haproxy: 기본값 haproxy.cfg, Docker 배치·초당 제한·SPA 로 바꾸면 따라 바뀜
await page.goto(`${base}/haproxy/`);
await settle();
const hpOut = async () => ({ conf: await page.locator("#hp-conf").innerText(), head: await page.locator("#out-h").innerText(), checks: await page.locator(".hp-check").allInnerTexts() });
out.haproxy = { def: await hpOut() };
await page.selectOption("#hp-layout", "docker");
await page.getByLabel("초당 요청 제한").fill("10");
await page.getByLabel("구성").selectOption("spa");
await settle();
await page.locator("#tr-front").fill("web:80");
await settle();
out.haproxy.docker = await hpOut();
// /envoy: 기본값 envoy.yaml·실행 명령, 백엔드 둘(weight)·같은 사용자는 같은 서버·SPA·HTTPS 없음으로 바꾸면 따라 바뀜
await page.goto(`${base}/envoy/`);
await settle();
const evOut = async () => ({ conf: await page.locator("#ev-conf").innerText(), checks: await page.locator(".ev-check").allInnerTexts(), run: await page.locator("#ev-run").textContent() });
out.envoy = { def: await evOut() };
await page.locator("textarea").first().fill("app1:8080 weight=2\napp2:8080");
await settle();
await page.getByLabel("나누는 방식").selectOption("ip_hash");
await page.locator("#px-health").fill("/healthz");
await page.getByLabel("구성").selectOption("spa");
await settle();
await page.locator("#tr-front").fill("web:80");
await page.getByLabel("HTTPS 인증서").selectOption("none");
await settle();
out.envoy.multi = await evOut();
// /nginx 오류 로그 탭: error.log → 종류별 알림, 줄 표
step = "nginxerr";
await page.goto(`${base}/nginx/?tab=errlog`);
await settle();
await put("#ngerr-in", fs.readFileSync("nginx-error.txt", "utf8"));
await settle();
await page.locator("#ngerr-table").evaluate((t) => t.closest("details").setAttribute("open", ""));
out.nginxerr = {
	hints: await page.locator(".ngerr-hint strong").allInnerTexts(),
	meta: await page.locator("#ngerr-meta").innerText().catch(() => null),
	rows: (await page.locator("#ngerr-table tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim())
};
// /server-tools TCP 통계 탭: nstat -az 하나 (누적) → 이전 칸까지 (그 사이 늘어난 만큼)
step = "tcpstat";
await page.goto(`${base}/server-tools/?tab=tcpstat`);
await settle();
await put("#tcp-in", fs.readFileSync("tcp-after.txt", "utf8"));
await settle();
out.tcpstat = { once: await page.locator(".tcp-hint strong").allInnerTexts() };
await put("#tcp-before", fs.readFileSync("tcp-before.txt", "utf8"));
await settle();
out.tcpstat.diff = await page.locator(".tcp-hint strong").allInnerTexts();
out.tcpstat.rows = (await page.locator("#tcp-table tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
out.tcpstat.head = (await page.locator("#tcp-table thead").innerText()).replace(/\s+/g, " ").trim();
out.tcpstat.meta = await page.locator("#tcp-meta").innerText();

// /server-tools 커널 설정 탭: busybox sysctl <키...> → 알림, 고치기 설정, 표
step = "sysctl";
await page.goto(`${base}/server-tools/?tab=sysctl`);
await settle();
await put("#sysctl-in", fs.readFileSync("sysctl-alpine.txt", "utf8"));
await settle();
out.sysctl = {
	hints: await page.locator(".sysctl-hint strong").allInnerTexts(),
	fix: await page.locator("#sysctl-fix").innerText(),
	rows: (await page.locator("#sysctl-table tbody tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()),
	meta: await page.locator("#sysctl-meta").innerText()
};

// /server-tools 컨테이너 한도 탭: --memory 1g --cpus 1.5 의 grep . → JVM 기본값 알림, 표
step = "cgroup";
await page.goto(`${base}/server-tools/?tab=cgroup`);
await settle();
await put("#cgroup-in", fs.readFileSync("cgroup-java.txt", "utf8"));
await settle();
out.cgroup = {
	hints: await page.locator(".cgroup-hint strong").allInnerTexts(),
	rows: (await page.locator("#cgroup-table tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()),
	meta: await page.locator("#cgroup-meta").innerText()
};

// /server-tools 프로세스 상세 탭: 스레드 500개 JVM 의 /proc/<pid>/status → 알림, 표
step = "procstatus";
await page.goto(`${base}/server-tools/?tab=procstatus`);
await settle();
await put("#procstatus-in", fs.readFileSync("procstatus-threads.txt", "utf8"));
await settle();
out.procstatus = {
	hints: await page.locator(".procstatus-hint strong").allInnerTexts(),
	rows: (await page.locator("#procstatus-table tr").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()),
	links: await page.locator(".procstatus-hint a.tab-link").allInnerTexts()
};
// 알림의 「컨테이너 한도 탭」 을 누르면 이 페이지 안에서 그 탭으로 (주소의 ?tab 도)
await page.locator(".procstatus-hint a.tab-link", { hasText: "컨테이너 한도 탭" }).click();
await settle();
out.procstatus.after = { tab: new URL(page.url()).searchParams.get("tab"), cgroupInput: await page.locator("#cgroup-in").isVisible() };

// 진단 탭마다 「예시」: 누르면 정답 자료를 불러와(따로 받는 조각) 그 탭의 알림이 나온다
step = "samples";
out.samples = {};
for (const [path, key, hint] of [["server-tools", "mem", "mem"], ["server-tools", "disk", "disk"], ["server-tools", "limits", "lim"], ["server-tools", "vmstat", "vm"], ["server-tools", "top", "top"], ["server-tools", "iostat", "io"], ["server-tools", "sockets", "sock"], ["server-tools", "tcpstat", "tcp"], ["server-tools", "sysctl", "sysctl"], ["server-tools", "cgroup", "cgroup"], ["server-tools", "procstatus", "procstatus"], ["server-tools", "oom", "oom"], ["server-tools", "svc", "svc"], ["server-tools", "lsof", "lsof"], ["docker", "ps", "ps"], ["nginx", "errlog", "ngerr"]]) {
	await page.goto(`${base}/${path}/?tab=${key}`);
	await settle();
	await page.locator(".sample-btn").first().click();
	await page.locator(`.${hint}-hint`).first().waitFor({ timeout: 10000 }).catch(() => {});
	await settle();
	out.samples[key] = await page.locator(`.${hint}-hint strong`).allInnerTexts();
}
// /server-tools 디스크 I/O 탭: iostat -xz → 느린 장치 알림, 표
step = "iostat";
await page.goto(`${base}/server-tools/`);
await settle();
await page.getByRole("tab", { name: "디스크 I/O (iostat)" }).click();
await settle();
await put("#io-in", fs.readFileSync("iostat-ubuntu.txt", "utf8"));
await settle();
out.iostat = {
	hints: await page.locator(".io-hint strong").allInnerTexts(),
	devs: await page.locator("#io-table tbody tr td:first-child").allInnerTexts(),
	meta: await page.locator("#io-meta").innerText().catch(() => null)
};
// /server-tools 프로세스 탭: busybox top → 좀비 알림, 표 (%CPU 큰 순)
step = "top";
await page.goto(`${base}/server-tools/`);
await settle();
await page.getByRole("tab", { name: "프로세스 (top)" }).click();
await settle();
await put("#top-in", fs.readFileSync("top-busybox.txt", "utf8"));
await settle();
out.top = {
	hints: await page.locator(".top-hint strong").allInnerTexts(),
	pids: await page.locator("#top-table tbody tr td:first-child").allInnerTexts(),
	meta: await page.locator("#top-meta").innerText().catch(() => null)
};
// /server-tools CPU·I/O 탭: vmstat + CPU 수 1 → r 경고, 표
step = "vmstat";
await page.goto(`${base}/server-tools/`);
await settle();
await page.getByRole("tab", { name: "CPU·I/O (vmstat)" }).click();
await settle();
await put("#vm-in", fs.readFileSync("vmstat-rocky-9.txt", "utf8"));
await page.locator("#vm-cpus").fill("1");
await settle();
out.vmstat = {
	hints: await page.locator(".vm-hint strong").allInnerTexts(),
	rows: await page.locator("#vm-table tbody tr td:first-child").allInnerTexts(),
	meta: await page.locator("#vm-meta").innerText().catch(() => null)
};
// /vuln: java -version → Java 하나로 읽음 (검사는 누르지 않는다: 바깥에 묻지 않음)
step = "javaVersion";
await page.goto(`${base}/vuln/`);
await settle();
await put("#vuln-in", fs.readFileSync("javaversion-temurin-8.txt", "utf8"));
await settle();
out.javaVersion = {
	status: (await page.locator("#vuln-status").innerText().catch(() => "")).trim(),
	notes: await page.locator(".vuln-parse-note").allInnerTexts(),
	enabled: await page.getByRole("button", { name: "검사", exact: true }).isEnabled()
};
// /gclog: jcmd VM.native_memory summary → NMT 요약, 알림, 범주 표 (committed 큰 순)
step = "nmt";
await page.goto(`${base}/gclog/`);
await settle();
await put("#gc-input", fs.readFileSync("nmt-21-G1.txt", "utf8"));
await page.locator("#nmt").waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.nmt = {
	meta: await page.locator("#nmt-meta").innerText().catch(() => null),
	hints: await page.locator(".nmt-hint strong").allInnerTexts(),
	cats: await page.locator("#nmt-table tbody tr td:first-child").allInnerTexts(),
	heapinfo: await page.locator("#heapinfo").count()
};
// /docker JVM 탭: -XshowSettings:all 출력 → 메모리·CPU·JDK 칸이 채워지고, JVM 이 찍은 최대 힙(247.50M)이 계산과 같다고 (Serial 생존 공간 설명)
step = "jvmShowSettings";
await page.goto(`${base}/docker/?tab=jvm`);
await settle();
await page.locator("details:has(#jvm-settings) summary").click();
await put("#jvm-settings", fs.readFileSync("showsettings-17-mem1g-cpu1.txt", "utf8"));
await page.locator("#jvm-settings-cmp").waitFor({ timeout: 15000 }).catch(() => {});
await settle();
out.jvmShowSettings = {
	mem: await page.locator("#jvm-mem").inputValue(),
	cpu: await page.locator("#jvm-cpu").inputValue(),
	jdk: await page.locator('[aria-label="JDK 버전"] [aria-pressed="true"]').innerText(),
	read: await page.locator("#jvm-settings-read").innerText().catch(() => null),
	cmp: await page.locator("#jvm-settings-cmp").innerText().catch(() => null),
	heap: await page.locator("#ergo-heap").innerText()
};
// 확장자 없는 이름 내려받기 (/server-tools logrotate → /etc/logrotate.d/<이름>): text/plain 으로 넘겨도 Chromium 이 .txt 를 붙이지 않는다
step = "dlNames";
await page.goto(`${base}/server-tools/?tab=logrotate`);
await settle();
const lrShown = (await page.locator("span.font-mono", { hasText: "/etc/logrotate.d/" }).first().innerText()).replace("/etc/logrotate.d/", "");
const lrDl = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.locator("span.font-mono", { hasText: "/etc/logrotate.d/" }).locator("xpath=..").getByRole("button", { name: "다운로드" }).click()]).then(([d]) => d).catch(() => null);
out.dlNames = { logrotate: { shown: lrShown, got: lrDl?.suggestedFilename() ?? null } };
// /jwt 헤더 점검: 자기 jwk 로 서명한 토큰 (unit 이 같은 키로 만들어 둔 것) → 검증 키 없이도 오류가 보인다
step = "jwtHeader";
await page.goto(`${base}/jwt/`);
await settle();
await put("#tok", fs.readFileSync("self-jwk.txt", "utf8").trim());
await page.locator("#jwt-header-issues").waitFor({ timeout: 10000 }).catch(() => {});
out.jwtHeader = (await page.locator("#jwt-header-issues li .font-semibold").allInnerTexts().catch(() => []));
// RFC 7797 떼어 낸 토큰 (헤더..서명): 디코딩 실패가 아니라 안내와 헤더 점검(crit·b64)이 보인다
step = "jwtDetached";
await put("#tok", fs.readFileSync("detached.txt", "utf8").trim());
await page.locator("#jwt-detached-note").waitFor({ timeout: 10000 }).catch(() => {});
out.jwtDetached = {
  note: await page.locator("#jwt-detached-note").innerText().catch(() => null),
  issues: await page.locator("#jwt-header-issues li .font-semibold").allInnerTexts().catch(() => []),
};
// 검증 키를 넣어도 "서명 불일치" 가 아니라 "확인할 수 없음"
await put("#verify-key", fs.readFileSync("p256.pem", "utf8"));
await page.waitForTimeout(300);
out.jwtDetached.verify = await page.locator("#verify-result").innerText().catch(() => null);
// 방문 기록: 탭을 바꾸거나 jq 공유 링크를 만든 뒤 다른 도구로 갔다가 뒤로 오면 그 도구 화면이 다시 보인다
// (history.replaceState(null, …) 이 SvelteKit 의 기록 정보를 지워 주소만 돌아오고 화면은 남던 버그)
step = "historyBack";
const backTo = async (from, act) => {
  await page.goto(`${base}${from}`);
  await settle();
  await act();
  await page.evaluate((href) => { const a = document.createElement("a"); a.href = href; a.id = "hist-go"; a.textContent = "go"; document.body.append(a); }, `${base}/uuid/`);
  await page.click("#hist-go");
  await page.waitForURL(/\/uuid\//);
  await settle();
  await page.goBack();
  await page.waitForFunction((p) => location.pathname.startsWith(p), from.split("?")[0], { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
  return { path: new URL(page.url()).pathname, h1: await page.locator("h1").first().innerText() };
};
out.historyBack = {
  curl: await backTo("/curl/", () => page.getByRole("tab", { name: "curl -v 출력 분석" }).click()),
  jq: await backTo("/json/?tab=jq", () => page.getByRole("button", { name: "이 식으로 링크 만들기" }).click()),
};
// 홈에 키를 붙여 넣고 JWT 서명 추천을 누르면 키에 맞는 알고리즘으로 열린다 (HS256 그대로면 키 글자를 HMAC 비밀로 써 버린다)
step = "homeKeyToJwt";
out.homeKeyToJwt = {};
for (const [name, file] of [["openssh", "ed25519-chacha20-poly1305.key"], ["pem", "rsa.pem"]]) {
  await page.goto(`${base}/`);
  await settle();
  await page.locator("#home-paste").fill(fs.readFileSync(file, "utf8"));
  const btn = page.locator('ul[aria-label="추천 도구"] li button', { hasText: "JWT" }).first();
  await btn.waitFor({ timeout: 10000 }).catch(() => {});
  await btn.click().catch(() => {});
  await page.waitForURL(/\/jwt\//, { timeout: 10000 }).catch(() => {});
  await settle();
  out.homeKeyToJwt[name] = { alg: await page.locator("#sign-alg").inputValue().catch(() => null), search: new URL(page.url()).search };
}
// HS 시크릿 칸에 키를 넣으면 서명하지 않고 키에 맞는 알고리즘을 알린다. 보통 시크릿은 그대로 서명
step = "hsKeyAsSecret";
await page.goto(`${base}/jwt/?tab=sign`);
await settle();
await page.locator("#sign-alg").selectOption("HS256");
await settle();
out.hsKeyAsSecret = {};
for (const [name, val] of [["pem", fs.readFileSync("rsa.pem", "utf8")], ["pub", fs.readFileSync("ed25519-chacha20-poly1305.pub", "utf8").trim()], ["secret", "a-perfectly-ordinary-but-long-hmac-secret-value"]]) {
  await page.locator("input#sign-key").fill(val);
  await page.waitForTimeout(300);
  out.hsKeyAsSecret[name] = {
    error: await page.locator("#sign-error").innerText({ timeout: 1000 }).catch(() => null),
    token: (await page.locator("#signed-token").innerText({ timeout: 1000 }).catch(() => "")).split(".").length,
  };
}
// /ssh 키 탭 → 「이 키로 JWT 서명」: /jwt 서명 탭이 그 키와 맞는 알고리즘으로 열린다 (암호 걸린 키는 비밀번호 칸). 공개키만이면 단추가 없다
step = "sshToJwt";
await page.goto(`${base}/ssh/?tab=key`);
await settle();
await put('textarea[aria-label="SSH 키"]', fs.readFileSync("ed25519-chacha20-poly1305.pub", "utf8"));
await settle();
out.sshToJwt = { pubOnly: await page.locator("#ssh-key-to-jwt").count() };
await put('textarea[aria-label="SSH 키"]', fs.readFileSync("ed25519-chacha20-poly1305.key", "utf8"));
await page.locator("#ssh-key-to-jwt").click({ timeout: 10000 }).catch(() => {});
await page.waitForURL(/\/jwt\//, { timeout: 10000 }).catch(() => {});
await settle();
out.sshToJwt.search = new URL(page.url()).search;
out.sshToJwt.alg = await page.locator("#sign-alg").inputValue().catch(() => null);
out.sshToJwt.keyHead = ((await page.locator("textarea#sign-key").inputValue().catch(() => "")) || "").split("\n")[0];
out.sshToJwt.pwField = await page.locator("#sign-key-pw").isVisible().catch(() => false);
// /keypair → 「이 키로 JWT 서명」: 만든 개인 JWK 째 /jwt 서명 탭으로, 키에 맞는 알고리즘·kid 로 토큰이 나온다. X25519(키 합의 전용)는 단추 없음
step = "keypairToJwt";
out.keypairToJwt = {};
for (const [name, alg, curve] of [["ed25519", "Ed25519"], ["p384", "ECDSA", "P-384"], ["x25519", "X25519"]]) {
  await page.goto(`${base}/keypair/`);
  await settle();
  await page.locator(`input[name="alg"][value="${alg}"]`).check();
  if (curve) await page.locator("#curve").selectOption(curve);
  await page.getByRole("button", { name: "키 쌍 생성" }).click();
  await page.locator('section.panel [role="tablist"]').waitFor({ timeout: 15000 }).catch(() => {});
  // 키가 실제로 만들어졌는지(결과 형식 탭) 함께: 단추가 없는 것이 생성 실패 때문이 아니게
  const r = { generated: (await page.locator('section.panel [role="tablist"] button', { hasText: "PEM" }).count()) > 0, button: await page.locator("#keypair-to-jwt").count() };
  if (r.button) {
    await page.locator("#keypair-to-jwt").click();
    await page.waitForURL(/\/jwt\//, { timeout: 10000 }).catch(() => {});
    await settle();
    r.alg = await page.locator("#sign-alg").inputValue().catch(() => null);
    await page.waitForFunction(() => (document.querySelector("#signed-token")?.textContent ?? "").split(".").length === 3, null, { timeout: 10000 }).catch(() => {});
    const tok = (await page.locator("#signed-token").innerText().catch(() => "")).trim();
    const h = JSON.parse(Buffer.from(tok.split(".")[0] || "e30", "base64url").toString());
    r.header = { alg: h.alg, kid: typeof h.kid === "string" && h.kid.length === 43 };
  }
  out.keypairToJwt[name] = r;
}
step = "errors";
out.errors = errors;
fs.writeFileSync(path.join(outDir, `widgets-${which}.json`), JSON.stringify(out, null, 1) + "\n");
await browser.close();
server.close();
