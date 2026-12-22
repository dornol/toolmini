// 빌드한 사이트의 /vuln(취약점 검사)을 실제 브라우저로 → <출력 폴더>/browser-<브라우저>.json
// fake: 바깥 API 를 fake.mjs 의 합성 자료로 대신 답하고 시각을 고정한다 → 화면 글이 세 브라우저에서 같아야 한다.
//       직접 넣기(제품·패키지·못 읽는 줄·취약점 없는 것)와 /deps 의 「취약점 전체 검사」로 넘어오기
// live: 실제 OSV·KEV·EPSS·endoflife.date 에 묻는다 (CORS 가 브라우저마다 통하는지). 자료가 날마다 바뀌므로 판정은 느슨하게
// node browser.mjs <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as pw from "playwright";
import { zipSync, strToU8, unzipSync, strFromU8 } from "fflate";
import { answer, NOW } from "./fake.mjs";

const [root, outDir, which] = process.argv.slice(2);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm" };
const server = http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
  if (!fs.existsSync(p) && fs.existsSync(p + ".html")) p += ".html";
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] ?? "application/octet-stream" }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const API = ["api.osv.dev", "raw.githubusercontent.com", "api.first.org", "endoflife.date"];

const TREE = [
  "runtimeClasspath - Runtime classpath of source set 'main'.",
  "+--- org.apache.tomcat.embed:tomcat-embed-core:9.0.80",
  "\\--- com.example:util:1.0.0",
].join("\n");

// 버전이 적힌 의존성 하나와 버전 없는 것(부모가 정함) 하나
const POM = `<project>
  <modelVersion>4.0.0</modelVersion>
  <artifactId>app</artifactId>
  <dependencies>
    <dependency><groupId>org.apache.tomcat.embed</groupId><artifactId>tomcat-embed-core</artifactId><version>9.0.80</version></dependency>
    <dependency><groupId>org.example</groupId><artifactId>managed</artifactId></dependency>
  </dependencies>
</project>`;
// WEB-INF/lib 에 pom.properties 가 든 jar 하나(group 을 앎)와 없는 jar 하나 (class 는 Java 8 머리만)
const CLS = new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52]);
const WAR = zipSync({
  "WEB-INF/lib/tomcat-embed-core-9.0.80.jar": zipSync({
    "META-INF/maven/org.apache.tomcat.embed/tomcat-embed-core/pom.properties": strToU8("groupId=org.apache.tomcat.embed\nartifactId=tomcat-embed-core\nversion=9.0.80\n"),
    "org/apache/catalina/Server.class": CLS,
  }),
  "WEB-INF/lib/plain-1.0.jar": zipSync({ "a/B.class": CLS }),
  "WEB-INF/classes/app/Main.class": CLS,
});

// 운영체제 패키지: Debian 12 의 openssl(고친 것 하나·못 고친 것 하나)과 걸리지 않는 zlib. 같은 소스가 두 번
const OS_LIST = ['PRETTY_NAME="Debian GNU/Linux 12 (bookworm)"', 'ID=debian', 'VERSION_ID="12"', "openssl 3.0.11-1~deb12u1", "openssl 3.0.11-1~deb12u1", "zlib 1:1.2.13.dfsg-1"].join("\n");

const browser = await pw[which].launch();

async function context(mode) {
  const ctx = await browser.newContext();
  const log = [];
  await ctx.route("**/*", async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    if (u.origin === base || /^(data|blob):/.test(u.protocol)) return r.continue();
    if (!API.includes(u.host)) {
      log.push(`blocked ${u.host}`);
      return r.abort();
    }
    if (mode === "live") {
      log.push(`${u.host}`);
      return r.continue();
    }
    // 브라우저가 보내는 사전 요청(OPTIONS)은 route 에 오지 않는다: 응답에 CORS 머리글만 붙인다
    const a = answer(req.url(), req.postData() ?? undefined, log);
    if (!a) return r.abort();
    return r.fulfill({ status: a.status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(a.body) });
  });
  const page = await ctx.newPage();
  if (mode === "fake") await page.clock.setFixedTime(new Date(NOW));
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  return { ctx, page, log, errors };
}

async function hydrated(page) {
  await page.waitForFunction(() => (localStorage.getItem("recent-tools") ?? "").length > 2, null, { timeout: 20000 });
}

/** 내려받은 xlsx 그대로 (base64) */
const files = {};
/** 단추를 눌러 내려받은 파일의 이름과 내용 */
async function download(page, name) {
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), page.getByRole("button", { name, exact: true }).click()]);
  const b = fs.readFileSync(await d.path());
  // xlsx 는 zip: 압축(CompressionStream)한 바이트는 브라우저마다 달라 세 브라우저 비교는 푼 XML 로, 파일 그대로는 files 에 따로 (make-export.sh 가 연다)
  if (!d.suggestedFilename().endsWith(".xlsx")) return { name: d.suggestedFilename(), text: b.toString("utf8") };
  files[`${which}-${name}-${Object.keys(files).length}`] = b.toString("base64");
  return { name: d.suggestedFilename(), parts: Object.fromEntries(Object.entries(unzipSync(new Uint8Array(b))).map(([k, v]) => [k, strFromU8(v)])), file: Object.keys(files).length - 1 };
}

/** 다시 열거나 떠나기 전: SvelteKit 이 시작하며 받는 모듈(오류 화면 등)이나 마우스가 멈춘 링크의 미리 받기(data-sveltekit-preload-data="hover")가
 *  끝나기 전에 떠나면 WebKit 이 "Importing a module script failed" 를 낸다 */
async function settle(page) {
  await page.mouse.move(0, 0);
  await page.waitForLoadState("networkidle");
}

/** 결과 화면을 글로: 요약 표, 대상별 제목·권고·취약점 줄 */
async function read(page) {
  await page.waitForFunction(() => /^결과:/.test(document.querySelector("#sum-h")?.textContent ?? "") && !document.querySelector("[aria-busy=true]"), null, { timeout: 120000 });
  return page.evaluate(() => {
    const t = (e) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
    const sections = [...document.querySelectorAll("main section[id^=t-]")].map((s) => ({
      title: t(s.querySelector("h2")),
      advice: [...s.querySelectorAll("li.alert")].map(t),
      rows: [...s.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t)),
      kev: [...s.querySelectorAll(".badge")].filter((b) => /실제 공격 중/.test(b.textContent)).length,
    }));
    const ids = [...document.querySelectorAll("main section[id^=id-]")].map((s) => ({
      title: t(s.querySelector("h2")),
      badges: [...s.querySelectorAll(".badge")].map(t),
      text: [...s.querySelectorAll("p")].map(t).filter(Boolean),
      rows: [...s.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t)),
    }));
    return {
      ids,
      summary: t(document.querySelector("#sum-h")),
      table: [...document.querySelectorAll("#vuln-summary tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t)),
      clean: t([...document.querySelectorAll("main p")].find((p) => p.textContent.startsWith("알려진 취약점 없음"))),
      notes: [...document.querySelectorAll("main [role=note].alert")].filter((e) => !e.matches("li") && !e.closest("[aria-label=배포판]")).map(t),
      os: [...document.querySelectorAll("[aria-label=배포판] p")].map(t),
      compare: document.querySelector("#vuln-compare")
        ? { title: t(document.querySelector("#vuln-compare h3")), rows: [...document.querySelectorAll("#vuln-compare tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t)) }
        : null,
      sections,
    };
  });
}

async function fake() {
  const { ctx, page, log, errors } = await context("fake");
  const out = {};
  // 직접 넣기
  await page.goto(`${base}/vuln`);
  await hydrated(page);
  await page.getByLabel("검사할 제품·라이브러리와 버전").fill("tomcat 9.0.80\nlodash@4.17.21\nfoo 1.0\nlodash@4.17.20\n톰캣 버전: 8.5.100");
  out.parsed = (await page.locator("[aria-live=polite]").first().textContent()).trim();
  out.inputErrors = await page.locator("ul[aria-label='읽지 못한 줄'] li").allTextContents();
  await page.getByRole("button", { name: "검사", exact: true }).click();
  out.direct = await read(page);
  // 내려받기 (화면의 거르기와 상관없이 전부)
  out.exports = { csv: await download(page, "CSV 저장"), xlsx: await download(page, "엑셀 저장"), md: await download(page, "Markdown 저장") };
  // 높음 이상·실제 공격만
  await page.getByLabel("높음 이상·실제 공격만").check();
  out.onlyHighRows = await page.locator("main section[id^=t-] tbody tr").count();
  // 의존성 트리 분석에서 넘어오기 (바로 검사)
  await page.goto(`${base}/deps`);
  await hydrated(page);
  await page.locator("textarea[aria-label='트리 출력']").fill(TREE);
  await page.getByRole("button", { name: "취약점 전체 검사" }).click();
  await page.waitForURL(/\/vuln\/?$/);
  out.handoff = await read(page);
  out.handoffInput = await page.getByLabel("검사할 제품·라이브러리와 버전").inputValue();
  // CVE 번호 찾아보기 (하나는 없는 번호)
  await page.getByLabel("검사할 제품·라이브러리와 버전").fill("CVE-2099-1001\ncve-2099-0404");
  out.idParsed = (await page.locator("[aria-live=polite]").first().textContent()).trim();
  await page.getByRole("button", { name: "검사", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("main section[id^=id-]").length === 2, null, { timeout: 60000 });
  out.lookup = await read(page);
  // pom.xml
  await page.getByLabel("검사할 제품·라이브러리와 버전").fill(POM);
  out.pomParsed = (await page.locator("[aria-live=polite]").first().textContent()).trim();
  out.pomErrors = await page.locator("ul[aria-label='읽지 못한 줄'] li").allTextContents();
  await page.getByRole("button", { name: "검사", exact: true }).click();
  await page.waitForFunction(() => /1개 중 1개/.test(document.querySelector("#sum-h")?.textContent ?? ""), null, { timeout: 60000 });
  out.pom = await read(page);
  // JAR 분석에서 넘어오기: pom.properties 가 있는 jar 만
  await page.goto(`${base}/jar`);
  await hydrated(page);
  await page.locator("input[type=file]").first().setInputFiles({ name: "app.war", mimeType: "application/java-archive", buffer: Buffer.from(WAR) });
  const jarBtn = page.getByRole("button", { name: /취약점 전체 검사/ });
  await jarBtn.waitFor({ timeout: 30000 });
  out.jarButton = (await jarBtn.textContent()).trim();
  await jarBtn.click();
  await page.waitForURL(/\/vuln\/?$/);
  out.jar = await read(page);
  out.jarInput = await page.getByLabel("검사할 제품·라이브러리와 버전").inputValue();
  // 운영체제 패키지 목록 (dpkg-query 꼴 + os-release): 배포판 지원 종료, dpkg 규칙의 버전 비교, 고친 버전 있는 것만
  await page.getByLabel("검사할 제품·라이브러리와 버전").fill(OS_LIST);
  out.osParsed = (await page.locator("[aria-live=polite]").first().textContent()).trim();
  await page.getByRole("button", { name: "검사", exact: true }).click();
  await page.waitForFunction(() => /2개 중 1개/.test(document.querySelector("#sum-h")?.textContent ?? ""), null, { timeout: 60000 });
  out.os = await read(page);
  await page.getByLabel("고친 버전 있는 것만").check();
  out.osFixedRows = await page.locator("main section[id^=t-] tbody tr").count();
  await page.getByLabel("고친 버전 있는 것만").uncheck();
  // 공지가 아주 많은 패키지(커널): 개수만, 상세는 실제 공격 목록에 오른 것만
  await page.getByLabel("검사할 제품·라이브러리와 버전").fill('ID=debian\nVERSION_ID="12"\nlinux 6.1.76-1\nzlib 1:1.2.13.dfsg-1');
  await page.getByRole("button", { name: "검사", exact: true }).click();
  await page.waitForFunction(() => /2개 중 1개/.test(document.querySelector("#sum-h")?.textContent ?? "") && !document.querySelector("[aria-busy=true]"), null, { timeout: 60000 });
  out.kernel = await read(page);
  // 올리기 전후 비교
  await page.getByLabel("올리기 전후 비교").check();
  await page.getByLabel("검사할 제품·라이브러리와 버전").fill("tomcat 9.0.80\nnpm:lodash@4.17.20\norg.example:gone:1.0");
  await page.getByLabel("올린 뒤 제품·라이브러리와 버전").fill("tomcat 9.0.107\nnpm:lodash@4.17.21");
  out.compareParsed = (await page.locator("[aria-live=polite]").first().textContent()).trim();
  await page.getByRole("button", { name: "검사", exact: true }).click();
  await page.waitForFunction(() => /올린 뒤/.test(document.querySelector("#sum-h")?.textContent ?? ""), null, { timeout: 60000 });
  out.compare = await read(page);
  out.compareCopy = await page.evaluate(() => document.querySelector("#vuln-compare h3")?.textContent);
  out.exports.compareMd = await download(page, "Markdown 저장");
  out.exports.compareXlsx = await download(page, "엑셀 저장");
  // 실제 공격 취약점(KEV): 지난번에 본 것은 1001·4003 → 4001·4002 가 새 것
  await page.goto(`${base}/kev`);
  await page.evaluate(() => {
    localStorage.setItem("kev-seen", JSON.stringify({ at: "2026-12-01", ids: ["CVE-2099-1001", "CVE-2099-4003"] }));
    localStorage.removeItem("kev-watch");
  });
  await settle(page);
  await page.reload();
  await hydrated(page);
  const kevRead = () =>
    page.evaluate(() => {
      const t = (e) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
      return {
        title: t(document.querySelector("#list-h")),
        fresh: t(document.querySelector("main section[aria-labelledby=list-h] .card-body > div .badge-primary")),
        rows: [...document.querySelectorAll("#kev-list tbody tr")].map((tr) => ({ cve: t(tr.querySelector("td:nth-child(2) a")), cells: [...tr.querySelectorAll(":scope > td")].map((td) => t(td).replace(/설명·조치.*$/, "").trim()), mine: tr.classList.contains("bg-warning/10") })),
        watch: t(document.querySelector("section[aria-labelledby=watch-h] [aria-live=polite]")),
        versions: [...document.querySelectorAll("[aria-label='내 버전 검사 결과'] li")].map(t),
      };
    });
  await page.waitForSelector("#kev-list", { timeout: 30000 });
  out.kev = { first: await kevRead() };
  await page.getByRole("button", { name: "예시" }).click();
  out.kev.watched = await kevRead();
  out.kev.stored = await page.evaluate(() => localStorage.getItem("kev-watch"));
  await page.getByRole("button", { name: "전체" }).click();
  out.exports.kev = await download(page, "CSV 저장");
  await page.getByLabel("내 제품만").check();
  out.kev.mine = await kevRead();
  await page.getByLabel("내 제품만").uncheck();
  await page.getByLabel("새 것만").check();
  out.kev.fresh = await kevRead();
  await page.getByLabel("새 것만").uncheck();
  await page.getByLabel("검색").fill("fortios");
  out.kev.search = await kevRead();
  await page.getByLabel("검색").fill("");
  await page.getByRole("button", { name: /내 버전 검사/ }).click();
  await page.waitForSelector("[aria-label='내 버전 검사 결과'] li", { timeout: 60000 });
  out.kev.versions = (await kevRead()).versions;
  await page.getByRole("button", { name: "모두 확인함" }).click();
  out.kev.afterSeen = await kevRead();
  // 다시 열어도 내 제품·확인함이 남는다
  await settle(page);
  await page.reload();
  await page.waitForSelector("#kev-list", { timeout: 30000 });
  out.kev.reloaded = await kevRead();
  // 내 제품 목록을 파일로 저장 → 다른 목록에 불러오기 (이미 있는 줄은 빼고 붙인다)
  out.exports.kevWatch = await download(page, "파일로 저장");
  const watchBox = page.getByLabel("내 제품 목록");
  await watchBox.fill("fortinet\nExample Extra 1.0");
  await page.locator("section[aria-labelledby=watch-h] input[type=file]").setInputFiles({ name: "watch.txt", mimeType: "text/plain", buffer: Buffer.from(out.exports.kevWatch.text) });
  await page.waitForSelector("#watch-import");
  out.kev.imported = { msg: (await page.locator("#watch-import").innerText()).trim(), text: await watchBox.inputValue() };
  // CVE 를 누르면 /vuln?q= 로 바로 찾아본다
  await page.locator("#kev-list a", { hasText: "CVE-2099-4001" }).click();
  await page.waitForURL(/\/vuln\/?\?q=CVE-2099-4001$/);
  await page.waitForFunction(() => document.querySelectorAll("main section[id^=id-]").length === 1, null, { timeout: 60000 });
  out.kev.link = await read(page);
  // Dockerfile 의 베이스 이미지 → 「지원 종료·취약점 확인」 → /vuln 이 바로 묻는다 (Tomcat 9.0.80 + Debian 12, 계열만 적힌 Node 16)
  await settle(page);
  await page.goto(`${base}/docker`);
  await hydrated(page);
  await page.getByRole("tab", { name: "Dockerfile" }).click();
  await page.getByRole("button", { name: "점검", exact: true }).click();
  await page.locator("#df-in").fill("FROM node:16 AS web\nRUN npm ci\nFROM bitnami/tomcat:9.0.80-debian-12-r0\nCOPY --from=web /app /app\n");
  out.dockerBases = await page.locator("#df-bases li").allInnerTexts();
  await page.getByRole("button", { name: "지원 종료·취약점 확인" }).click();
  await page.waitForURL(/\/vuln\/?$/);
  out.dockerVuln = await read(page);
  out.dockerVuln.eol = await page.locator("[aria-label=배포판]").allInnerTexts();
  out.requests = [...new Set(log)].sort();
  out.errors = errors;
  await ctx.close();
  return out;
}

async function live() {
  const { ctx, page, log, errors } = await context("live");
  await page.goto(`${base}/vuln`);
  await hydrated(page);
  await page.getByLabel("검사할 제품·라이브러리와 버전").fill("tomcat 9.0.80\nnpm:lodash@4.17.20\nCVE-2021-44228");
  await page.getByRole("button", { name: "검사", exact: true }).click();
  const r = await read(page);
  // 운영체제 패키지 (실제 배포판 공지): 오래된 openssl 은 걸린다
  await page.getByLabel("검사할 제품·라이브러리와 버전").fill('ID=debian\nVERSION_ID="12"\nopenssl 3.0.11-1~deb12u1\ncurl 7.88.1-10+deb12u1');
  await page.getByRole("button", { name: "검사", exact: true }).click();
  await page.waitForFunction(() => /2개 중/.test(document.querySelector("#sum-h")?.textContent ?? ""), null, { timeout: 120000 });
  const os = await read(page);
  // 실제 공격 취약점 목록
  await page.goto(`${base}/kev`);
  await page.waitForSelector("#kev-list", { timeout: 60000 });
  const kev = await page.evaluate(() => ({ title: document.querySelector("#list-h")?.textContent, total: document.querySelector("section[aria-labelledby=list-h] .text-xs")?.textContent }));
  const out = {
    os: { summary: os.summary, os: os.os, sections: os.sections.map((s) => ({ title: s.title, first: s.advice[0], rows: s.rows.length })) },
    kev,
    summary: r.summary,
    notes: r.notes,
    sections: r.sections.map((s) => ({ title: s.title, first: s.advice[0], advice: s.advice.length, rows: s.rows.length, kev: s.kev })),
    ids: r.ids.map((x) => ({ title: x.title, badges: x.badges, summary: x.text[0], packages: x.rows.map((row) => row[1]) })),
    hosts: [...new Set(log)].sort(),
    errors,
  };
  await ctx.close();
  return out;
}

const out = { browser: `${which} ${browser.version()}`, fake: await fake(), live: await live() };
out.files = Object.values(files);
await browser.close();
server.close();
fs.writeFileSync(path.join(outDir, `browser-${which}.json`), JSON.stringify(out, null, 1) + "\n");
