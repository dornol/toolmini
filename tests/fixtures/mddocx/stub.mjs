// Markdown → DOCX 고정 자료에서 쓰는 그림 (브라우저 대신): 색을 칠한 PNG 를 직접 만든다
import zlib from "node:zlib";

export function png(w, h, rgb) {
  const crcT = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (t, d) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([l, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.from([0, ...Array.from({ length: w }, () => rgb).flat()]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ihdr),
      chunk("IDAT", zlib.deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

const RED = {
  data: png(12, 8, [220, 30, 30]),
  type: "png",
  width: 12,
  height: 8,
};
const WIDE = {
  data: png(2000, 100, [30, 120, 220]),
  type: "png",
  width: 2000,
  height: 100,
};
const DIAGRAM = {
  data: png(200, 80, [40, 170, 120]),
  type: "png",
  width: 200,
  height: 80,
};
const FILES = { "img/red.png": RED, "red.png": RED, "wide.png": WIDE };

/** markdownToDocx 의 그림·mermaid 자리 (페이지에서는 올린 파일과 미리보기 SVG 가 들어간다) */
export const STUB = {
  image: async (href) => FILES[href] ?? null,
  mermaid: async () => DIAGRAM,
};
/** 경우마다 바꿔 보는 쪽 설정 */
export const OPTIONS = {
  basic: { pageNumbers: true },
  lists: {},
  tables: { pageSize: "A4 landscape" },
  code: { fontSize: 12 },
  quotes: { pageSize: "letter", margin: "25mm" },
  images: { pageSize: "A5", margin: "10mm" },
};
