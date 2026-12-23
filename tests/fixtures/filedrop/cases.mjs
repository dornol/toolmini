// 홈 화면 파일 넣기 시험 사례: 다른 시험의 고정 자료(tests/fixtures)와 그 자리에서 만든 합성 파일
// expect: 맨 위 추천 "slug#target" (글 파일은 "text:slug#target"), kind: filedetect 의 kind
// 판정 기준 파일만 쓰고 사용자 자료는 넣지 않는다
import fs from "node:fs";
import zlib from "node:zlib";
import crypto from "node:crypto";

const FIX = process.env.FIXTURES ?? new URL("../", import.meta.url).pathname;
const read = (f) => new Uint8Array(fs.readFileSync(FIX + f));
const pemToDer = (pem) => new Uint8Array(Buffer.from(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""), "base64"));

/** 저장한 바이트만으로 만들 수 있는 것 (epub·dmp 는 만드는 모듈이 있어 vitest·jiti 에서만) */
export async function cases() {
  const out = [
    { id: "pdf", name: "a.pdf", bytes: read("pdf/a.pdf"), kind: "pdf", expect: "pdf#" },
    { id: "hwp", name: "merging-cell.hwp", bytes: read("hwp/hwplib/merging-cell.hwp"), kind: "hwp", expect: "hwp#" },
    { id: "hwpx", name: "report.hwpx", bytes: read("hwp/report.hwpx"), kind: "hwp", expect: "hwp#" },
    { id: "docx", name: "minutes.docx", bytes: read("docx/minutes.docx"), kind: "docx", expect: "hwp#" },
    { id: "xlsx", name: "orders.xlsx", bytes: read("csv/orders-openpyxl.xlsx"), kind: "xlsx", expect: "csv#" },
    { id: "jar", name: "mrjar.jar", bytes: read("jar/mrjar.jar"), kind: "jar", expect: "jar#" },
    // 확장자가 바뀌어도 안을 보고 고른다
    { id: "jar-renamed", name: "library.bin", bytes: read("jar/mrjar.jar"), kind: "jar", expect: "jar#" },
    { id: "class", name: "Hello.class", bytes: read("jar/hello-17.class"), kind: "class", expect: "jar#" },
    { id: "jks", name: "keystore.ks", bytes: read("keystore/j21-jks.ks"), kind: "keystore", expect: "keystore#" },
    { id: "jceks", name: "secret.ks", bytes: read("keystore/j21-jceks.ks"), kind: "keystore", expect: "keystore#" },
    { id: "p12", name: "server.ks", bytes: read("keystore/j21-pkcs12.ks"), kind: "p12", expect: "keystore#" },
    { id: "p12-trust", name: "truststore.p12", bytes: read("keystore/j21-truststore-nopass.p12"), kind: "p12", expect: "keystore#" },
    { id: "der", name: "ca.der", bytes: pemToDer(fs.readFileSync(FIX + "keystore/ca.crt", "utf8")), kind: "der", expect: "x509#" },
    { id: "pem", name: "int.crt", bytes: read("keystore/int.crt"), kind: "text", expect: "text:x509#" },
    { id: "gzip", name: "data.gz", bytes: read("compress/files/py-gzip-9.gz"), kind: "gzip", expect: "base64#gzip" },
    { id: "gc-gz", name: "gc.log.gz", bytes: new Uint8Array(zlib.gzipSync(fs.readFileSync(FIX + "gc/j21-zgen.log"))), kind: "gzip", expect: "gclog#" },
    { id: "gc-text", name: "gc.log", bytes: read("gc/j17-z.log"), kind: "text", expect: "text:gclog#" },
    { id: "png", name: "dot.png", bytes: read("pdf/dot.png"), kind: "image", expect: "image-edit#edit" },
    { id: "jpg", name: "photo.jpg", bytes: read("pdf/photo.jpg"), kind: "image", expect: "image-edit#edit" },
    // JPEG 인데 이름은 .png
    { id: "jpg-as-png", name: "photo.png", bytes: read("pdf/photo.jpg"), kind: "image", label: "그림 (JPEG)", expect: "image-edit#edit" },
    { id: "csv", name: "status.csv", bytes: read("http/iana-status.csv"), kind: "text", expect: "csv#" },
    { id: "svg", name: "icon.svg", bytes: new TextEncoder().encode('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#08f"/></svg>'), kind: "svg", expect: "image-edit#edit" },
    { id: "hprof", name: "heap.hprof", bytes: new TextEncoder().encode("JAVA PROFILE 1.0.2\0\0\0\0\x08"), kind: "hprof", expect: "hash#" },
    { id: "ole-doc", name: "old.doc", bytes: Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(504).fill(0)]), kind: "ole", expect: "hash#" },
    { id: "binary", name: "random.dat", bytes: Uint8Array.from({ length: 256 }, (_, i) => (i * 73 + 11) & 255), kind: "binary", expect: "hash#" },
    { id: "empty", name: "empty.txt", bytes: new Uint8Array(0), kind: "text", expect: null },
  ];
  const { buildEpub } = await import("../../../src/lib/epub.ts");
  const epub = await buildEpub([{ title: "1장", lines: ["첫 문단", "", "둘째 문단"] }], { title: "시험 책", blank: "keep", join: false, indent: false, id: "urn:uuid:00000000-0000-4000-8000-000000000000", modified: new Date("2026-01-01T00:00:00Z") });
  out.push({ id: "epub", name: "book.epub", bytes: epub, kind: "epub", expect: "epub#view" });
  const { DUMPS } = await import("../dmp/gen.mjs");
  out.push({ id: "dmp", name: "crash.dmp", bytes: new Uint8Array(DUMPS["syn-x64-av"]()), kind: "dmp", expect: "dmp#" });
  return out;
}

// 브라우저 시험: 누를 추천(data-cand)과 그 도구 화면에 나와야 할 글. how: input(기본)·drop·paste
const DOT_SHA256 = crypto.createHash("sha256").update(fs.readFileSync(FIX + "pdf/dot.png")).digest("hex");
export const BROWSER = {
  pdf: { click: ["file:pdf#"], see: { "file:pdf#": ["a.pdf · 3쪽", "한 PDF 로 받기 (3쪽)"] } },
  hwp: { click: ["file:hwp#"], see: { "file:hwp#": ["merging-cell.hwp", "HWP 5.0.5.0", "표 1", "6,6"] } },
  hwpx: { click: ["file:hwp#"], see: { "file:hwp#": ["report.hwpx", "장애 보고서", "커넥션 풀 크기 조정"] }, how: "drop" },
  docx: { click: ["file:hwp#"], see: { "file:hwp#": ["minutes.docx", "Word (DOCX)", "주간 회의록"] } },
  xlsx: { click: ["file:csv#"], see: { "file:csv#": ["3행 × 11열", "주문번호", "카드번호"] } },
  "jar-renamed": { click: ["file:jar#"], see: { "file:jar#": ["library.bin", "Java 11 이상에서 실행됩니다", "META-INF/versions/17"] } },
  class: { click: ["file:jar#"], see: { "file:jar#": ["Hello.class", "class 파일 버전 61.0"] } },
  jks: { click: ["file:keystore#"], see: { "file:keystore#": ["keystore.ks", "항목 3개", "ec.example.com"] } },
  p12: { click: ["file:keystore#"], see: { "file:keystore#": ["server.ks", "PKCS12", "항목 3개"] } },
  der: { click: ["file:x509#"], see: { "file:x509#": ["파일: ca.der", "CN=Test Root CA", "자체 서명 확인"] } },
  pem: { click: ["text:x509#"], see: { "text:x509#": ["CN=Test Intermediate", "발급자 CN=Test Root CA"] } },
  gzip: { click: ["file:base64#gzip"], see: { "file:base64#gzip": ["data.gz (6.6 KB)", "6.6 KB → 52.4 KB", "A-00000,상품0"] } },
  "gc-gz": { click: ["file:gclog#"], see: { "file:gclog#": ["21.0.13.1+2-LTS", "GC 멈춤 38번"] } },
  "gc-text": { click: ["text:gclog#"], see: { "text:gclog#": ["17.0.21.1+2", "GC 멈춤 42번"] } },
  png: {
    how: "paste",
    click: ["file:image-edit#edit", "file:image-edit#convert", "file:qr#read", "file:ascii#art", "file:pdf#", "file:base64#file", "file:hash#"],
    see: {
      "file:image-edit#edit": ["다른 이미지"],
      "file:image-edit#convert": ["dot.png", "40×30"],
      "file:qr#read": ["코드를 찾지 못했습니다"],
      "file:ascii#art": ["dot.png"],
      "file:pdf#": ["dot.png · 그림 · 313 B"],
      "file:base64#file": ["dot.png · 313 B → 442 B"],
      "file:hash#": ["dot.png (313 B)", DOT_SHA256],
    },
  },
  "jpg-as-png": { click: ["file:image-edit#edit"], see: { "file:image-edit#edit": ["다른 이미지"] } },
  csv: { click: ["file:csv#"], see: { "file:csv#": ["75행 × 3열", "Switching Protocols"] } },
  svg: { click: ["file:image-edit#edit"], see: { "file:image-edit#edit": ["다른 이미지"] } },
  hprof: { click: [], see: {} },
  "ole-doc": { click: [], see: {} },
  empty: { click: [], see: {} },
  epub: { click: ["file:epub#view"], see: { "file:epub#view": ["둘째 문단"] } },
  dmp: { click: ["file:dmp#"], see: { "file:dmp#": ["crash.dmp", "null 포인터 쓰기", "demo.exe+0x1a2b3"] } },
};

/** <dir> 에 파일과 files.json (browser.mjs 가 읽음) */
export async function writeCases(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const list = [];
  for (const c of await cases()) {
    const b = BROWSER[c.id];
    if (!b) continue;
    fs.writeFileSync(`${dir}/${c.id}`, c.bytes);
    list.push({ id: c.id, name: c.name, ...b });
  }
  fs.writeFileSync(`${dir}/files.json`, JSON.stringify(list, null, 1));
}

if (process.argv[1] === new URL(import.meta.url).pathname) await writeCases(process.argv[2]);
