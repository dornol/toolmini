// make-browser.sh 가 남긴 browser-<브라우저>.json 판정: 세 브라우저가 같고, 화면에서 받은 파일이 node 에서 같은 설정으로 만든 것과 바이트까지 같다
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as G from "../../../src/lib/imggen.ts";

export const BROWSERS = ["chromium", "firefox", "webkit"];
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const file = (name, b) => ({ name, length: b.length, sha256: sha(b) });
const enc = (s) => new TextEncoder().encode(s);

/** 화면에서 고른 것과 같은 설정으로 node 에서 만든 파일 */
export function expectedFiles() {
  const f = {};
  f.phDefault = file("placeholder-800x600.png", G.encode(G.placeholder({ ...G.DEFAULT_PLACEHOLDER, text: undefined }), "png"));
  f.phJpeg = file("placeholder-97x61.jpg", G.encode(G.placeholder({ ...G.DEFAULT_PLACEHOLDER, w: 97, h: 61, cross: true, border: true, text: undefined }), "jpeg", { quality: 85 }));
  for (const [k] of G.PATTERNS) f[`pattern-${k}`] = file(`${k}-fixture-200x150.png`, G.encode(G.pattern({ kind: k, w: 200, h: 150, seed: "fixture" }), "png"));
  f.triWebp = file("triangles-fixture-200x150.webp", G.encode(G.pattern({ kind: "triangles", w: 200, h: 150, seed: "fixture" }), "webp"));
  f.identiconPng = file("identicon-120.png", G.encode(G.identicon("alice", 120), "png"));
  f.identiconSvg = file("identicon-120.svg", enc(G.identiconSvg("alice", 120)));
  f.avatarSvg = file("avatar.svg", enc(G.avatarSvg("김민준", 128, "circle")));
  const up = G.pattern({ kind: "noise", w: 640, h: 480, seed: "upload" });
  G.drawCentered(up, "UPLOAD TEST", [255, 255, 255, 255], 0.6, 0.15);
  for (const [k, n] of [["under", 5242879], ["limit", 5242880], ["over", 5242881]]) f[k] = file(`exact-${n}.jpg`, G.encode(up, "jpeg", { padTo: n }));
  const ex = {};
  for (let o = 1; o <= 8; o++) {
    const st = G.storeForOrientation(G.orientationUpright(o), o);
    const j = G.encode(st, "jpeg", { quality: 90, exif: o }), p = G.encode(st, "png", { exif: o });
    ex[`orientation-${o}.jpg`] = { length: j.length, sha256: sha(j) };
    ex[`orientation-${o}.png`] = { length: p.length, sha256: sha(p) };
  }
  f.exifZip = { name: "exif-orientation-1-8.zip", entries: ex };
  f.oddZip = { name: "upload-test-files.zip", entries: Object.fromEntries(G.oddFiles().map((o) => [o.name.normalize("NFC"), { length: o.bytes.length, sha256: sha(o.bytes) }])) };
  return f;
}

export function checkBrowsers(dir) {
  const read = (b) => JSON.parse(fs.readFileSync(path.join(dir, `browser-${b}.json`), "utf8"));
  const [c, ...rest] = BROWSERS.map(read);
  for (const o of rest) assert.deepEqual({ ...o, which: c.which }, c, `${o.which} 가 chromium 과 다르다`);
  assert.deepEqual(c.errors, []);
  const want = expectedFiles();
  // 한글 NFC·NFD 이름은 zip 안에서 같은 이름이 되므로 하나로 센다
  const nfc = Object.keys(want.oddZip.entries).length;
  assert.equal(Object.keys(c.files.oddZip.entries).length, nfc);
  assert.deepEqual(c.files, want);
  assert.equal(c.phInfo, `800×600 · ${G.fmtBytes(want.phDefault.length)}`);
  assert.equal(c.phUnsupported, "글꼴에 없는 글자는 ? 로 그립니다: 한 글");
  assert.equal(c.avatarText, "민준");
  assert.equal(c.upBytes, `한도 5,242,880 B (5.00 MiB) · 이 형식으로 그림만 담으면 ${G.fmtBytes(G.encode((() => { const u = G.pattern({ kind: "noise", w: 640, h: 480, seed: "upload" }); G.drawCentered(u, "UPLOAD TEST", [255, 255, 255, 255], 0.6, 0.15); return u; })(), "jpeg").length)}`);
  assert.deepEqual(c.upSet, ["한도 − 1 5,242,879 B 받기", "딱 한도 5,242,880 B 받기", "한도 + 1 5,242,881 B 받기"]);
  assert.match(c.upConfig, /spring\.servlet\.multipart\.max-file-size=5MB\n/);
  assert.match(c.upConfig, /client_max_body_size 5m;/);
  // 10KB(1000 단위) PNG 는 그림만으로 커서 세 개 모두 못 만든다고 알린다
  assert.equal(c.upSmall.length, 3);
  for (const s of c.upSmall) assert.match(s, /PNG 는 그림만으로 .* 바이트로 만들 수 없습니다/);
  assert.deepEqual(c.upSmall.map((s) => s.match(/^\S+ \S+ ?\S* ([\d,]+) B/)?.[1]), ["9,999", "10,000", "10,001"]);
  assert.deepEqual(c.odd, G.oddFiles().map((o) => o.name.normalize("NFC")));
  return c;
}
