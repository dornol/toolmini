// 빌드한 사이트의 /docker 「docker stats」 탭을 실제 브라우저로 → <출력 폴더>/browser-<브라우저>.json
// 페이지 예시, 세 번 잰 예시, 실제 docker stats 출력(호스트 메모리 넣기·-a·스트리밍 파일), JVM 힙 계산으로 넘기기, 홈 화면에 붙여 넣기
// 화면 글만 남긴다 → 세 브라우저가 같아야 하고 저장본과도 같아야 한다
// node browser.mjs <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as pw from "playwright";

const [root, outDir, which] = process.argv.slice(2);
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const server = http.createServer((req, res) => {
  let p = path.join(
    root,
    decodeURIComponent(new URL(req.url, "http://x").pathname),
  );
  if (fs.existsSync(p) && fs.statSync(p).isDirectory())
    p = path.join(p, "index.html");
  if (!fs.existsSync(p) && fs.existsSync(p + ".html")) p += ".html";
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res
    .writeHead(200, {
      "content-type": TYPES[path.extname(p)] ?? "application/octet-stream",
    })
    .end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const txt = (f) => fs.readFileSync(f, "utf8");
const { host } = JSON.parse(txt("meta.json"));

const browser = await pw[which].launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

/** 표: 컨테이너마다 [이름(배지 포함), 사용, 한도, 사용률, 여유, (변화), PIDS] 와 그 아래 설명 */
async function read() {
  const table = page.locator("#stats-table");
  const rows = [];
  for (const tr of await table.locator("tbody tr").all()) {
    const tds = (await tr.locator("td").allInnerTexts()).map((s) =>
      s.replace(/\s+/g, " ").trim(),
    );
    if (await tr.getAttribute("data-name"))
      rows.push({ cells: tds.slice(0, -1), notes: [] });
    else rows.at(-1).notes.push(tds[0]);
  }
  const summary = (await page.locator("#stats-summary").innerText())
    .replace(/\s+/g, " ")
    .trim();
  const notes = (
    await page.locator('#stats-summary ~ [role="note"]').allInnerTexts()
  ).map((s) => s.trim());
  const snaps = (await page.locator("#stats-snaps").count())
    ? (await page.locator("#stats-snaps").innerText()).trim()
    : null;
  return { summary, snaps, notes, rows };
}

const out = { which };
await page.goto(`${base}/docker`);
await page.getByRole("tab", { name: "docker stats" }).click();
out.sample = await read();

await page.getByRole("button", { name: "세 번 잰 예시" }).click();
out.trend = await read();

// 실제 출력: 한도 없는 컨테이너가 하나라 호스트 메모리를 모른다 → 넣으면 한도 없음으로
await page.locator("#stats-in").fill(txt("nostream.txt"));
out.realNoHost = (await read()).summary;
await page
  .locator("#stats-host")
  .fill(`Total Memory: ${(host / 1024 ** 3).toFixed(3)}GiB`);
out.real = await read();
await page.locator("#stats-host").fill("");
await page.locator("#stats-in").fill(txt("all.txt"));
out.all = await read();
await page.locator("#stats-in").fill(txt("stream.txt"));
out.stream = await read();

// JVM 힙 계산으로 넘기기: 예시의 shop-api-1 (512MiB) → JVM 메모리 탭
await page.getByRole("button", { name: "예시", exact: true }).click();
await page
  .locator('tr[data-name="shop-api-1"]')
  .getByRole("button", { name: "JVM 힙 계산" })
  .click();
out.jvm = {
  mem: await page.locator("#jvm-mem").inputValue(),
  heap: (await page.locator("#ergo-heap").innerText()).trim(),
  tab: (await page.getByRole("tab", { selected: true }).innerText()).trim(),
};

// kubectl top pods --containers + 한도 목록 (k3s 에서 받은 것)
await page.getByRole("tab", { name: "docker stats" }).click();
await page
  .locator("#stats-in")
  .fill(txt("k8s-top-containers.txt") + "\n" + txt("k8s-limits.txt"));
out.k8s = await read();

// 디스크 탭: 페이지 예시(빈 Docker 안에서 받은 df·df -v)
await page.getByRole("tab", { name: "디스크 (system df)" }).click();
out.df = {
  totals: (await page.locator("#df-totals tbody tr").allInnerTexts()).map((s) =>
    s.replace(/\s+/g, " ").trim(),
  ),
  commands: (await page.locator("#df-commands > li").allInnerTexts()).map((s) =>
    s.replace(/\s+/g, " ").trim(),
  ),
  top: (await page.locator("#df-top tr").allInnerTexts()).map((s) =>
    s.replace(/\s+/g, " ").trim(),
  ),
};

// 홈 화면에 붙여 넣기 → 추천 첫 번째가 docker stats 탭
await page.goto(`${base}/`);
await page.getByLabel("붙여 넣을 내용").fill(txt("all.txt"));
const first = page
  .getByRole("list", { name: "추천 도구" })
  .getByRole("button")
  .first();
out.home = (await first.innerText()).replace(/\s+/g, " ").trim();
await first.click();
await page.locator("#stats-table").waitFor();
out.homeTab = (
  await page.getByRole("tab", { selected: true }).innerText()
).trim();
out.homeRows = await page.locator("#stats-table tbody tr[data-name]").count();
out.errors = errors;

await browser.close();
server.close();
fs.writeFileSync(
  path.join(outDir, `browser-${which}.json`),
  JSON.stringify(out, null, 2) + "\n",
);
