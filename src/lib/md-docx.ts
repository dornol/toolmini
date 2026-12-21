// Markdown → Word(.docx). /md-to-pdf 의 "DOCX 저장". marked 의 토큰(미리보기와 같은 GFM·![[그림]]·\pagebreak)을 docx 라이브러리의 문단·표로 옮긴다.
// 제목은 Word 기본 스타일(Heading 1~6)이라 Word 의 목차·탐색 창이 그대로 동작하고, 목록은 Word 번호 매기기, 표는 Word 표.
// 그림·mermaid 그림은 부르는 쪽이 PNG 등으로 준다 (브라우저에서는 canvas 로, 시험에서는 고정 바이트로).
import type { Token, Tokens } from "marked";
import hljs from "highlight.js/lib/common";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IRunOptions,
  type ParagraphChild,
} from "docx";
import { createMarked } from "./md-render";

export type DocxImage = {
  data: Uint8Array;
  type: "png" | "jpg" | "gif" | "bmp";
  width: number;
  height: number;
};
export type DocxOptions = {
  title?: string;
  /** /md-to-pdf 의 용지 값: A4, A5, letter, "A4 landscape" */
  pageSize?: string;
  /** "18mm" 처럼 */
  margin?: string;
  /** 본문 글자 크기 (px, 미리보기와 같은 값) */
  fontSize?: number;
  pageNumbers?: boolean;
  /** 그림 주소 → 그림 (없으면 null: 대신 [그림: 이름] 글로) */
  image?: (href: string) => Promise<DocxImage | null>;
  /** mermaid 코드 → 그린 그림 (없으면 null: 코드 블록으로) */
  mermaid?: (code: string) => Promise<DocxImage | null>;
};
export type DocxResult = { data: Uint8Array; notes: string[] };

const PAGE_MM: Record<string, [number, number]> = {
  A4: [210, 297],
  A5: [148, 210],
  letter: [215.9, 279.4],
};
const TWIP_PER_MM = 1440 / 25.4;
const FONT = "맑은 고딕";
const MONO = "Consolas";
const LINK_COLOR = "0969DA";
const QUOTE_COLOR = "57606A";

/** marked 가 남겨 두는 HTML 개체(&amp; 등)를 글자로 (&#x41; 같은 숫자 개체는 marked 가 이미 푼다) */
const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  middot: "·",
};
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n =
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff
        ? String.fromCodePoint(n)
        : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

// ── 코드 하이라이트: highlight.js 결과의 span 을 GitHub 테마(미리보기의 github.css) 색 글자로 ──
const HL: Record<string, Partial<IRunOptions>> = {
  keyword: { color: "D73A49" },
  doctag: { color: "D73A49" },
  "template-tag": { color: "D73A49" },
  "template-variable": { color: "D73A49" },
  type: { color: "D73A49" },
  title: { color: "6F42C1" },
  attr: { color: "005CC5" },
  attribute: { color: "005CC5" },
  literal: { color: "005CC5" },
  meta: { color: "005CC5" },
  number: { color: "005CC5" },
  operator: { color: "005CC5" },
  variable: { color: "005CC5" },
  "selector-attr": { color: "005CC5" },
  "selector-class": { color: "005CC5" },
  "selector-id": { color: "005CC5" },
  regexp: { color: "032F62" },
  string: { color: "032F62" },
  built_in: { color: "E36209" },
  symbol: { color: "E36209" },
  comment: { color: "6A737D" },
  code: { color: "6A737D" },
  formula: { color: "6A737D" },
  name: { color: "22863A" },
  quote: { color: "22863A" },
  "selector-tag": { color: "22863A" },
  "selector-pseudo": { color: "22863A" },
  subst: { color: "24292E" },
  section: { color: "005CC5", bold: true },
  bullet: { color: "735C0F" },
  emphasis: { italics: true },
  strong: { bold: true },
  addition: { color: "22863A" },
  deletion: { color: "B31D28" },
};
/** 코드 → 줄마다 [글, 꾸밈] 조각 (색은 가장 안쪽 span 을 따른다) */
export function highlightLines(
  code: string,
  lang?: string,
): { text: string; style: Partial<IRunOptions> }[][] {
  const name = lang?.trim().split(/\s/)[0] ?? "";
  const html =
    name && hljs.getLanguage(name)
      ? hljs.highlight(code, { language: name, ignoreIllegals: true }).value
      : code.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const lines: { text: string; style: Partial<IRunOptions> }[][] = [[]];
  const stack: Partial<IRunOptions>[] = [{}];
  const re = /<span class="([^"]*)">|<\/span>|([^<]+)/g;
  for (let m; (m = re.exec(html));) {
    if (m[1] !== undefined) {
      const cls = m[1].split(/\s+/)[0].replace(/^hljs-/, "");
      stack.push({ ...stack[stack.length - 1], ...(HL[cls] ?? {}) });
    } else if (m[0] === "</span>") {
      if (stack.length > 1) stack.pop();
    } else {
      const style = stack[stack.length - 1];
      const parts = decodeEntities(m[2]).replace(/\t/g, "    ").split("\n");
      parts.forEach((p, i) => {
        if (i) lines.push([]);
        if (p) lines[lines.length - 1].push({ text: p, style });
      });
    }
  }
  return lines;
}

type Ctx = {
  quote: number;
  list?: { ref: string; level: number; instance: number };
  indent?: number;
};
type Block = Paragraph | Table;

class Converter {
  notes: string[] = [];
  /** 번호 목록의 시작 번호마다 번호 정의 하나 (Word 는 정의마다 시작 번호를 둔다) */
  starts = new Set<number>();
  private instance = 0;
  private images = new Map<string, Promise<DocxImage | null>>();
  constructor(
    private opt: DocxOptions,
    private maxWidth: number,
    private body: number,
  ) {}

  private img(href: string) {
    let p = this.images.get(href);
    if (!p)
      this.images.set(
        href,
        (p = this.opt.image
          ? this.opt.image(href).catch(() => null)
          : Promise.resolve(null)),
      );
    return p;
  }
  private imageRun(im: DocxImage, alt: string, w?: number, h?: number) {
    let width = w ?? (h ? (im.width * h) / im.height : im.width);
    let height = h ?? (w ? (im.height * w) / im.width : im.height);
    if (width > this.maxWidth) {
      height = (height * this.maxWidth) / width;
      width = this.maxWidth;
    }
    return new ImageRun({
      type: im.type,
      data: im.data,
      transformation: { width: Math.round(width), height: Math.round(height) },
      altText: { name: alt || "image", description: alt, title: alt },
    });
  }

  async inline(
    tokens: Token[] | undefined,
    fmt: Partial<IRunOptions> = {},
  ): Promise<ParagraphChild[]> {
    const out: ParagraphChild[] = [];
    for (const t of tokens ?? []) {
      switch (t.type) {
        case "text":
        case "escape": {
          const tt = t as Tokens.Text;
          if (tt.tokens?.length)
            out.push(...(await this.inline(tt.tokens, fmt)));
          else this.text(out, decodeEntities(tt.text), fmt);
          break;
        }
        case "strong":
          out.push(
            ...(await this.inline((t as Tokens.Strong).tokens, {
              ...fmt,
              bold: true,
            })),
          );
          break;
        case "em":
          out.push(
            ...(await this.inline((t as Tokens.Em).tokens, {
              ...fmt,
              italics: true,
            })),
          );
          break;
        case "del":
          out.push(
            ...(await this.inline((t as Tokens.Del).tokens, {
              ...fmt,
              strike: true,
            })),
          );
          break;
        case "codespan":
          out.push(
            new TextRun({
              ...fmt,
              text: decodeEntities((t as Tokens.Codespan).text),
              style: "VerbatimChar",
            }),
          );
          break;
        case "br":
          out.push(new TextRun({ break: 1 }));
          break;
        case "link": {
          const l = t as Tokens.Link;
          const kids = (await this.inline(l.tokens, {
            ...fmt,
            style: "Hyperlink",
          })) as TextRun[];
          if (/^(https?:|mailto:)/i.test(l.href))
            out.push(new ExternalHyperlink({ link: l.href, children: kids }));
          else out.push(...kids);
          break;
        }
        case "image":
        case "wikiImage": {
          const it = t as Tokens.Image & { width?: string; height?: string };
          const alt =
            it.type === "image"
              ? decodeEntities(it.text)
              : (it.href.split("/").pop() ?? "");
          const im = await this.img(it.href);
          if (im)
            out.push(
              this.imageRun(
                im,
                alt,
                it.width ? +it.width : undefined,
                it.height ? +it.height : undefined,
              ),
            );
          else {
            this.notes.push(`그림을 넣지 못함: ${it.href}`);
            this.text(out, `[그림: ${alt || it.href}]`, {
              ...fmt,
              color: QUOTE_COLOR,
            });
          }
          break;
        }
        case "html": {
          const h = (t as Tokens.HTML).text;
          if (/^<br\s*\/?>$/i.test(h.trim()))
            out.push(new TextRun({ break: 1 }));
          else this.text(out, decodeEntities(h.replace(/<[^>]*>/g, "")), fmt);
          break;
        }
        case "checkbox":
          break; // 목록 항목에서 ☑·☐ 로 따로 넣는다
        default:
          if ("tokens" in t && Array.isArray(t.tokens))
            out.push(...(await this.inline(t.tokens as Token[], fmt)));
          else if ("text" in t && typeof t.text === "string")
            this.text(out, decodeEntities(t.text), fmt);
      }
    }
    return out;
  }
  /** 문단 안의 줄바꿈(부드러운 줄바꿈)은 띄어쓰기로: 미리보기(HTML)와 같게 */
  private text(out: ParagraphChild[], s: string, fmt: Partial<IRunOptions>) {
    if (s) out.push(new TextRun({ ...fmt, text: s.replace(/\n/g, " ") }));
  }

  private para(
    children: ParagraphChild[],
    ctx: Ctx,
    extra: Record<string, unknown> = {},
  ): Paragraph {
    // 인용은 Word 의 "Quote" 스타일 (겹친 인용은 한 단계마다 더 들여서: pandoc 도 그렇게 읽는다), 목록 항목의 둘째 문단부터는 항목만큼 들여서
    const quote = ctx.quote
      ? {
          style: "Quote",
          ...(ctx.quote > 1 ? { indent: { left: 360 * (ctx.quote - 1) } } : {}),
        }
      : {};
    const cont = ctx.indent
      ? { indent: { left: ctx.indent + 360 * Math.max(0, ctx.quote - 1) } }
      : {};
    return new Paragraph({
      children,
      ...quote,
      ...cont,
      ...(ctx.list
        ? {
            numbering: {
              reference: ctx.list.ref,
              level: ctx.list.level,
              instance: ctx.list.instance,
            },
          }
        : {}),
      ...extra,
    });
  }

  async blocks(tokens: Token[], ctx: Ctx): Promise<Block[]> {
    const out: Block[] = [];
    for (const t of tokens) {
      switch (t.type) {
        case "space":
        case "def":
          break;
        case "heading": {
          const h = t as Tokens.Heading;
          const level = [
            HeadingLevel.HEADING_1,
            HeadingLevel.HEADING_2,
            HeadingLevel.HEADING_3,
            HeadingLevel.HEADING_4,
            HeadingLevel.HEADING_5,
            HeadingLevel.HEADING_6,
          ][h.depth - 1];
          out.push(
            this.para(
              await this.inline(h.tokens),
              { quote: ctx.quote },
              { heading: level },
            ),
          );
          break;
        }
        case "paragraph":
        case "text": {
          const p = t as Tokens.Paragraph;
          out.push(
            this.para(
              await this.inline(
                p.tokens ?? [
                  { type: "text", raw: p.text, text: p.text } as Token,
                ],
              ),
              ctx,
            ),
          );
          if (ctx.list)
            ctx = { quote: ctx.quote, indent: 420 * (ctx.list.level + 1) }; // 목록 항목의 둘째 문단부터는 글머리표 없이 들여서
          break;
        }
        case "hr":
          out.push(
            new Paragraph({
              border: {
                bottom: {
                  style: BorderStyle.SINGLE,
                  size: 6,
                  color: "D0D7DE",
                  space: 1,
                },
              },
              children: [],
            }),
          );
          break;
        case "pagebreak":
          out.push(new Paragraph({ children: [new PageBreak()] }));
          break;
        case "blockquote":
          out.push(
            ...(await this.blocks((t as Tokens.Blockquote).tokens, {
              quote: ctx.quote + 1,
            })),
          );
          break;
        case "code":
          out.push(...(await this.code(t as Tokens.Code, ctx)));
          break;
        case "list":
          out.push(...(await this.list(t as Tokens.List, ctx)));
          break;
        case "table":
          out.push(
            await this.table(t as Tokens.Table),
            new Paragraph({ children: [] }),
          );
          break;
        case "html": {
          const s = decodeEntities(
            (t as Tokens.HTML).text.replace(/<[^>]*>/g, ""),
          ).trim();
          if (s) out.push(this.para([new TextRun(s)], ctx));
          break;
        }
        default:
          if ("tokens" in t && Array.isArray(t.tokens))
            out.push(this.para(await this.inline(t.tokens as Token[]), ctx));
      }
    }
    return out;
  }

  private async code(c: Tokens.Code, ctx: Ctx): Promise<Block[]> {
    if (c.lang?.trim().toLowerCase() === "mermaid") {
      const im = this.opt.mermaid
        ? await this.opt.mermaid(c.text).catch(() => null)
        : null;
      if (im)
        return [
          this.para(
            [this.imageRun(im, "mermaid")],
            { quote: ctx.quote },
            { alignment: AlignmentType.CENTER },
          ),
        ];
      this.notes.push("mermaid 그림을 그리지 못해 코드로 넣음");
    }
    const lines = highlightLines(c.text, c.lang);
    return lines.map((runs, i) =>
      this.para(
        runs.map((r) => new TextRun({ text: r.text, ...r.style })),
        { quote: 0, indent: (ctx.indent ?? 0) + 360 * ctx.quote || undefined },
        // pandoc·LibreOffice 도 코드로 읽는 "Source Code" 스타일 (글꼴·바탕은 스타일에). 첫 줄 앞·끝 줄 뒤만 띄운다
        {
          style: "SourceCode",
          spacing: {
            before: i ? 0 : 120,
            after: i === lines.length - 1 ? 160 : 0,
            line: 276,
          },
        },
      ),
    );
  }

  private async list(l: Tokens.List, ctx: Ctx): Promise<Block[]> {
    const level = ctx.list ? Math.min(ctx.list.level + 1, 8) : 0;
    const start = typeof l.start === "number" ? l.start : 1;
    if (l.ordered) this.starts.add(start);
    const ref = l.ordered ? `ol-${start}` : "ul";
    const instance = ++this.instance;
    const out: Block[] = [];
    for (const item of l.items) {
      const lead: ParagraphChild[] = item.task
        ? [new TextRun(item.checked ? "☒ " : "☐ ")]
        : [];
      let first = true;
      for (const t of item.tokens) {
        if (t.type === "checkbox" || t.type === "space") continue;
        if (t.type === "list") {
          out.push(
            ...(await this.list(t as Tokens.List, {
              quote: ctx.quote,
              list: { ref, level, instance },
            })),
          );
          continue;
        }
        if (first && (t.type === "text" || t.type === "paragraph")) {
          const p = t as Tokens.Paragraph;
          out.push(
            this.para([...lead, ...(await this.inline(p.tokens))], {
              quote: ctx.quote,
              list: { ref, level, instance },
            }),
          );
          first = false;
          continue;
        }
        // 항목 안의 둘째 문단·코드 등: 글머리표 없이 항목 들여쓰기만
        out.push(
          ...(await this.blocks([t], {
            quote: ctx.quote,
            indent: 420 * (level + 1),
          })),
        );
        first = false;
      }
    }
    return out;
  }

  private async table(t: Tokens.Table): Promise<Table> {
    // 정렬을 적지 않은 칸은 Word 기본(왼쪽)에 맡긴다: 적으면 다른 도구가 "왼쪽 정렬"로 읽는다
    const align = (a: string | null) =>
      a === "center"
        ? AlignmentType.CENTER
        : a === "right"
          ? AlignmentType.RIGHT
          : a === "left"
            ? AlignmentType.LEFT
            : undefined;
    const border = { style: BorderStyle.SINGLE, size: 4, color: "D0D7DE" };
    const cell = async (c: Tokens.TableCell, i: number, head: boolean) =>
      new TableCell({
        children: [
          new Paragraph({
            alignment: align(t.align[i]),
            style: head ? "TableHeading" : undefined,
            children: await this.inline(c.tokens),
          }),
        ],
        shading: head
          ? { type: ShadingType.CLEAR, fill: "F6F8FA", color: "auto" }
          : undefined,
        margins: { top: 60, bottom: 60, left: 100, right: 100 },
        borders: { top: border, bottom: border, left: border, right: border },
      });
    const rows = [
      new TableRow({
        tableHeader: true,
        children: await Promise.all(t.header.map((c, i) => cell(c, i, true))),
      }),
      ...(await Promise.all(
        t.rows.map(
          async (r) =>
            new TableRow({
              children: await Promise.all(r.map((c, i) => cell(c, i, false))),
            }),
        ),
      )),
    ];
    return new Table({
      rows,
      width: { size: 100, type: WidthType.PERCENTAGE },
    });
  }
}

/** 용지·여백 (twip) */
export function pageGeometry(pageSize = "A4", margin = "18mm") {
  const [name, orient] = pageSize.split(" ");
  const [w, h] = PAGE_MM[name] ?? PAGE_MM.A4;
  const landscape = orient === "landscape";
  const m = parseFloat(margin) || 18;
  return {
    width: Math.round((landscape ? h : w) * TWIP_PER_MM),
    height: Math.round((landscape ? w : h) * TWIP_PER_MM),
    landscape,
    margin: Math.round(m * TWIP_PER_MM),
    /** 본문 폭 (그림 최대 폭, 96dpi 픽셀) */
    contentPx: (((landscape ? h : w) - 2 * m) / 25.4) * 96,
  };
}

export async function markdownToDocx(
  source: string,
  opt: DocxOptions = {},
): Promise<DocxResult> {
  const g = pageGeometry(opt.pageSize, opt.margin);
  // px → 반 포인트 (1px = 0.75pt)
  const body = Math.round((opt.fontSize ?? 14) * 1.5);
  const conv = new Converter(opt, Math.floor(g.contentPx), body);
  const tokens = createMarked().lexer(source);
  const children = await conv.blocks(tokens, { quote: 0 });
  if (!children.length) children.push(new Paragraph({ children: [] }));

  const bulletChars = ["•", "◦", "▪"];
  const levels = (
    fmt: (typeof LevelFormat)[keyof typeof LevelFormat],
    start: number,
  ) =>
    Array.from({ length: 9 }, (_, level) => ({
      level,
      format: fmt,
      text:
        fmt === LevelFormat.BULLET ? bulletChars[level % 3] : `%${level + 1}.`,
      start: level === 0 ? start : 1,
      alignment: AlignmentType.LEFT,
      style: {
        paragraph: { indent: { left: 420 * (level + 1), hanging: 300 } },
      },
    }));
  const heading = (pt: number, extra: Partial<IRunOptions> = {}) => ({
    run: {
      size: Math.round(pt * 2),
      bold: true,
      color: "1F2328",
      font: FONT,
      ...extra,
    },
    paragraph: { spacing: { before: 280, after: 120 }, keepNext: true },
  });
  const pt = body / 2; // 본문 pt
  const doc = new Document({
    title: opt.title,
    creator: "toolmini",
    styles: {
      default: {
        document: {
          run: { font: FONT, size: body, color: "1F2328" },
          paragraph: { spacing: { after: 120, line: 300 } },
        },
        heading1: heading(pt * 2, {}),
        heading2: heading(pt * 1.5),
        heading3: heading(pt * 1.25),
        heading4: heading(pt),
        heading5: heading(pt * 0.875),
        heading6: heading(pt * 0.85, { color: QUOTE_COLOR }),
        hyperlink: { run: { color: LINK_COLOR, underline: {} } },
      },
      // 이름은 pandoc 이 쓰고 읽는 것과 같게: 다른 도구로 옮겨도 코드·표 머리로 남는다
      paragraphStyles: [
        {
          id: "SourceCode",
          name: "Source Code",
          basedOn: "Normal",
          run: { font: MONO, size: Math.max(16, Math.round(body * 0.85)) },
          paragraph: {
            spacing: { before: 0, after: 0 },
            keepLines: true,
            shading: { type: ShadingType.CLEAR, fill: "F6F8FA", color: "auto" },
            indent: { left: 120, right: 120 },
          },
        },
        {
          id: "Quote",
          name: "Quote",
          basedOn: "Normal",
          run: { color: QUOTE_COLOR },
          paragraph: {
            border: {
              left: {
                style: BorderStyle.SINGLE,
                size: 18,
                color: "D0D7DE",
                space: 8,
              },
            },
          },
        },
        {
          id: "TableHeading",
          name: "Table Heading",
          basedOn: "Normal",
          run: { bold: true },
          paragraph: { spacing: { after: 0 } },
        },
      ],
      characterStyles: [
        {
          id: "VerbatimChar",
          name: "Verbatim Char",
          run: {
            font: MONO,
            shading: { type: ShadingType.CLEAR, fill: "EFF1F3", color: "auto" },
          },
        },
      ],
    },
    numbering: {
      config: [
        { reference: "ul", levels: levels(LevelFormat.BULLET, 1) },
        ...[...conv.starts].map((s) => ({
          reference: `ol-${s}`,
          levels: levels(LevelFormat.DECIMAL, s),
        })),
      ],
    },
    sections: [
      {
        properties: {
          page: {
            // docx 는 가로(LANDSCAPE)면 폭·높이를 스스로 바꿔 쓴다: 세로 기준 값을 준다
            size: g.landscape
              ? {
                  width: g.height,
                  height: g.width,
                  orientation: PageOrientation.LANDSCAPE,
                }
              : {
                  width: g.width,
                  height: g.height,
                  orientation: PageOrientation.PORTRAIT,
                },
            margin: {
              top: g.margin,
              bottom: g.margin,
              left: g.margin,
              right: g.margin,
            },
          },
        },
        footers: opt.pageNumbers
          ? {
              default: new Footer({
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                      new TextRun({
                        children: [PageNumber.CURRENT],
                        size: Math.round(body * 0.8),
                        color: QUOTE_COLOR,
                      }),
                    ],
                  }),
                ],
              }),
            }
          : undefined,
        children,
      },
    ],
  });
  const data = new Uint8Array(await Packer.toArrayBuffer(doc));
  return { data, notes: [...new Set(conv.notes)] };
}
