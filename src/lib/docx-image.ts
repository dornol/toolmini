// DOCX 저장(md-docx.ts)에 넣을 그림을 브라우저에서 만든다: Word 가 읽는 PNG·JPEG·GIF·BMP 는 그대로,
// SVG·WebP·AVIF·ICO 와 mermaid 그림(SVG)은 canvas 로 PNG 로 바꾼다 (SVG 는 2배로 그려 선명하게, 문서 속 크기는 원래 크기).
import type { DocxImage } from "./md-docx";

const KEEP: Record<string, DocxImage["type"]> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/bmp": "bmp",
};
const BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
};

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error("그림을 읽지 못했습니다"));
    img.src = src;
  });
}

/** 그림을 canvas 에 그려 PNG 로. canvas 가 더럽혀지면(SVG 의 foreignObject 를 막는 브라우저) 예외 */
async function rasterize(
  src: string,
  width: number,
  height: number,
  scale: number,
): Promise<DocxImage> {
  const img = await load(src);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width * scale));
  c.height = Math.max(1, Math.round(height * scale));
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; // 투명한 바탕은 Word 의 어두운 테마에서 글자가 안 보인다
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((ok, fail) => {
    try {
      c.toBlob(ok, "image/png");
    } catch (e) {
      fail(e);
    }
  });
  if (!blob) throw new Error("PNG 로 바꾸지 못했습니다");
  return {
    data: new Uint8Array(await blob.arrayBuffer()),
    type: "png",
    width,
    height,
  };
}

/** 올린 그림 파일 → 문서에 넣을 그림 */
export async function blobToDocxImage(
  blob: Blob,
  name = "",
): Promise<DocxImage | null> {
  const type =
    blob.type || BY_EXT[name.split(".").pop()?.toLowerCase() ?? ""] || "";
  const keep = KEEP[type];
  if (keep) {
    const bmp = await createImageBitmap(blob);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return {
      data: new Uint8Array(await blob.arrayBuffer()),
      type: keep,
      ...size,
    };
  }
  if (type === "image/svg+xml") return svgToDocxImage(await blob.text());
  const url = URL.createObjectURL(
    type && type !== blob.type ? new Blob([blob], { type }) : blob,
  );
  try {
    const img = await load(url);
    return await rasterize(
      url,
      img.naturalWidth || 300,
      img.naturalHeight || 150,
      1,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** SVG 글의 크기: width·height 속성(px), 없거나 %면 viewBox, mermaid 의 style="max-width: …px" */
export function svgSize(svg: string): { width: number; height: number } {
  const head = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "";
  const attr = (n: string) =>
    new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, "i").exec(head)?.[1];
  const px = (v?: string) =>
    v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? parseFloat(v) : NaN;
  const vb = attr("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const vw = vb?.length === 4 ? vb[2] : NaN;
  const vh = vb?.length === 4 ? vb[3] : NaN;
  let w = px(attr("width"));
  let h = px(attr("height"));
  const max = parseFloat(
    /max-width:\s*([\d.]+)px/.exec(attr("style") ?? "")?.[1] ?? "",
  );
  if (!(w > 0)) w = max > 0 ? max : vw;
  if (!(h > 0)) h = vw > 0 && vh > 0 ? (w * vh) / vw : vh;
  return { width: w > 0 ? w : 300, height: h > 0 ? h : 150 };
}

/** SVG 글 → PNG (2배). 크기를 속성으로 박아 넣어야 브라우저가 그 크기로 그린다 */
export async function svgToDocxImage(svg: string): Promise<DocxImage> {
  const { width, height } = svgSize(svg);
  const sized = svg.replace(/<svg\b([^>]*)>/i, (_, a: string) => {
    const rest = a.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, "");
    // 파일로 올린 SVG 에 xmlns 가 없으면 그림으로 읽히지 않는다
    const ns = /\sxmlns\s*=/.test(rest)
      ? ""
      : ' xmlns="http://www.w3.org/2000/svg"';
    return `<svg${rest}${ns} width="${width}" height="${height}">`;
  });
  const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(sized);
  const img = await rasterize(url, width, height, 2);
  return { ...img, width, height };
}
