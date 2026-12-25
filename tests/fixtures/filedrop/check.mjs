// make-browser.sh 가 남긴 browser-<브라우저>.json 판정: 세 브라우저가 같고, 홈 추천 첫째가 filedetect 와 같으며, 누른 도구가 그 파일을 열어 표시를 다 보였는지
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cases, BROWSER } from "./cases.mjs";

export const BROWSERS = ["chromium", "firefox", "webkit"];
/** foliate-js paginator.js 의 알려진 오류 (epub 보기에서만, 이 문구만) */
export const FOLIATE_RESIZE = /^\/epub\/[^:]*: Cannot destructure property 'style' of 'el' as it is null\.$/;
/** 탭이 주소에 남는 도구 */
const TAB_URL = { "qr#read": "?tab=read", "hash#": "?tab=file", "image-edit#convert": "?tab=convert", "image-edit#bg": "?tab=bg", "ascii#art": "?tab=art", "epub#view": "?tab=view" };

export async function checkBrowsers(dir) {
  const read = (b) => JSON.parse(fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"));
  const all = BROWSERS.map(read);
  const want = Object.fromEntries((await cases()).map((c) => [c.id, c]));
  for (const o of all) {
    // foliate-js 가 장 문서의 body 가 생기기 전에 ResizeObserver 로 다시 그리며 내는 오류 (static/reader/foliate/VENDOR.md): 책은 그대로 뜬다. 이것만 봐준다
    assert.deepEqual(o.errors.filter((e) => !FOLIATE_RESIZE.test(e)), [], `${o.which}: 페이지 오류`);
    // 새로 고친 뒤에는 넘긴 파일이 없고, 저장소에도 남지 않는다
    assert.equal(o.afterReload, false, `${o.which}: 새로 고친 뒤에도 파일이 남음`);
    assert.ok(!o.storage.session.some((k) => /toolmini/.test(k)), `${o.which}: sessionStorage ${o.storage.session}`);
    // 남아도 되는 것: epub 보기의 읽던 자리 (책 식별자·위치만)
    assert.deepEqual(o.storage.local.filter((k) => !/^toolmini\.reader\.pos:/.test(k)), [], `${o.which}: localStorage`);
    assert.deepEqual(Object.keys(o.cases).sort(), Object.keys(BROWSER).sort(), o.which);
    for (const [id, r] of Object.entries(o.cases)) {
      const at = `${o.which} ${id}`;
      assert.equal(r.error, undefined, `${at}: ${r.error}`);
      const c = want[id];
      // 맨 위 추천 (글 파일은 글로 넘기는 추천이 맨 위일 수 있다)
      const top = c.expect === null ? undefined : c.expect.startsWith("text:") ? c.expect : `file:${c.expect}`;
      assert.equal(r.cands[0], top, `${at}: 맨 위 추천`);
      assert.match(r.info, new RegExp(`^${c.name.replace(/\./g, "\\.")} · `), `${at}: ${r.info}`);
      if (c.label) assert.ok(r.info.includes(c.label), `${at}: ${r.info}`);
      if (id === "hprof") assert.match(r.note, /jmap -histo/);
      else if (id === "ole-doc") assert.match(r.note, /DOCX·XLSX/);
      else assert.equal(r.note, null, at);
      // 글 파일은 칸에 글이 들어가고, 바이너리는 비어 있다
      // (textarea 는 줄바꿈을 \n 으로 맞춘다)
      assert.equal(r.pasted, c.kind === "text" || c.kind === "svg" ? new TextDecoder().decode(c.bytes).replace(/\r\n?/g, "\n").length : 0, `${at}: 칸에 든 글 길이`);
      for (const k of BROWSER[id].click) {
        const v = r[k];
        assert.ok(v && !v.missing, `${at}: ${k} 추천이 없음`);
        const [slug, target] = k.replace(/^(file|text):/, "").split("#");
        assert.equal(v.path, `/${slug}/${TAB_URL[`${slug}#${target}`] ?? ""}`, `${at} ${k}: 주소`);
        assert.deepEqual(v.seen, BROWSER[id].see[k], `${at} ${k}: 화면에 나와야 할 글`);
        assert.equal(v.text, undefined, `${at} ${k}`);
      }
    }
  }
  // 세 브라우저가 같은 추천·같은 화면 (Firefox 의 붙여 넣기는 끌어다 놓기로 대신했으므로 info 만 같으면 된다)
  const [c, ...rest] = all;
  for (const o of rest) assert.deepEqual(o.cases, c.cases, `${o.which} 가 chromium 과 다르다`);
  return all;
}
