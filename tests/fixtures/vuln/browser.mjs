// 빌드한 사이트의 /vuln(취약점 검사)을 실제 브라우저로 → <출력 폴더>/browser-<브라우저>.json
// fake: 바깥 API 를 fake.mjs 의 합성 자료로 대신 답하고 시각을 고정한다 → 화면 글이 세 브라우저에서 같아야 한다.
//       직접 넣기(제품·패키지·못 읽는 줄·취약점 없는 것)와 /deps 의 「취약점 전체 검사」로 넘어오기
// live: 실제 OSV·KEV·EPSS·endoflife.date 에 묻는다 (CORS 가 브라우저마다 통하는지). 자료가 날마다 바뀌므로 판정은 느슨하게
// node browser.mjs <빌드 폴더> <출력 폴더> <chromium|firefox|webkit>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as pw from "playwright";
import { zipSync, strToU8 } from "fflate";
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
      notes: [...document.querySelectorAll("main [role=note].alert")].filter((e) => !e.matches("li")).map(t),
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
  const out = {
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
await browser.close();
server.close();
fs.writeFileSync(path.join(outDir, `browser-${which}.json`), JSON.stringify(out, null, 1) + "\n");
