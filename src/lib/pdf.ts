/**
 * PDF 쪽 편집: 합치기·나누기·순서 바꾸기·돌리기·지우기·뽑기, 그림 → PDF, 암호 풀기·걸기.
 * 쪽 다루기는 @cantoo/pdf-lib (MIT, pdf-lib 를 이어 관리하는 갈래). 미리보기 그림은 페이지에서 pdfjs-dist 로 그린다.
 * 모두 브라우저 안에서 하고, 라이브러리는 이 도구를 열 때만 받는다.
 */
import { PDFDocument, degrees } from '@cantoo/pdf-lib';

export class PdfPasswordError extends Error {
	constructor(public wrong: boolean) {
		super(wrong ? '암호가 맞지 않습니다' : '열기 암호가 걸린 PDF 입니다');
	}
}

export type Opened = { doc: PDFDocument; pages: number; rotations: number[]; sizes: [number, number][]; encrypted: boolean; title?: string };

/** PDF 열기. 암호가 걸렸으면 PdfPasswordError (암호를 넣으면 풀어서 연다) */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<Opened> {
	if (!isPdf(bytes)) throw new Error('PDF 파일이 아닙니다 (%PDF- 로 시작하지 않음)');
	let doc: PDFDocument;
	try {
		doc = await PDFDocument.load(bytes, password ? { password, updateMetadata: false } : { updateMetadata: false });
	} catch (e) {
		const m = e instanceof Error ? `${e.name} ${e.message}` : String(e);
		if (/EncryptedPDFError|is encrypted/i.test(m)) throw new PdfPasswordError(false);
		if (/password incorrect/i.test(m)) throw new PdfPasswordError(true);
		throw new Error(`PDF 를 읽지 못했습니다: ${e instanceof Error ? e.message : m}`);
	}
	const pages = doc.getPages();
	return {
		doc,
		pages: pages.length,
		rotations: pages.map((p) => norm(p.getRotation().angle)),
		sizes: pages.map((p) => {
			const { width, height } = p.getSize();
			return [width, height];
		}),
		encrypted: !!password,
		title: doc.getTitle() || undefined
	};
}

export const isPdf = (b: Uint8Array) => {
	// 앞 1KB 안에 %PDF- 가 있으면 PDF (앞에 쓰레기 바이트가 붙은 파일도 리더들은 연다)
	const head = new TextDecoder('latin1').decode(b.subarray(0, 1024));
	return head.includes('%PDF-');
};
const norm = (a: number) => ((Math.round(a / 90) * 90) % 360 + 360) % 360;

// ── 쪽 목록으로 새 PDF 만들기 ──
/** 결과의 한 쪽: 어느 원본의 몇 번째 쪽(0부터)을, 원래 방향에서 얼마나 더 돌려서 */
export type PageRef = { src: string; index: number; rotate: number };

export type BuildOptions = {
	title?: string;
	/** 결과에 걸 열기 암호 (AES-256). 비우면 암호 없음 */
	password?: string;
};

export async function buildPdf(pages: PageRef[], sources: Map<string, PDFDocument>, o: BuildOptions = {}): Promise<Uint8Array> {
	if (!pages.length) throw new Error('쪽이 없습니다');
	const out = await PDFDocument.create();
	// 원본마다 한 번에 복사해야 글꼴·그림 같은 공유 자원이 쪽마다 중복되지 않는다
	const want = new Map<string, number[]>();
	for (const p of pages) {
		const l = want.get(p.src) ?? [];
		if (!l.includes(p.index)) l.push(p.index);
		want.set(p.src, l);
	}
	const copied = new Map<string, Map<number, ReturnType<PDFDocument['getPage']>>>();
	for (const [src, idx] of want) {
		const doc = sources.get(src);
		if (!doc) throw new Error(`원본 ${src} 이 없습니다`);
		const cps = await out.copyPages(doc, idx);
		copied.set(src, new Map(idx.map((i, k) => [i, cps[k]])));
	}
	const used = new Set<unknown>();
	for (const p of pages) {
		let page = copied.get(p.src)!.get(p.index)!;
		// 같은 쪽을 두 번 넣으면 따로 복사해야 한다 (한 쪽 객체는 한 번만 붙일 수 있다)
		if (used.has(page)) [page] = await out.copyPages(sources.get(p.src)!, [p.index]);
		used.add(page);
		const base = norm(page.getRotation().angle);
		page.setRotation(degrees(norm(base + p.rotate)));
		out.addPage(page);
	}
	out.setProducer('toolmini');
	out.setCreator('toolmini');
	if (o.title) out.setTitle(o.title);
	if (o.password) out.encrypt({ userPassword: o.password, ownerPassword: o.password });
	return out.save({ useObjectStreams: true });
}

// ── 쪽 범위 ──
/**
 * "1-3, 5, 8-" → [[0,1,2],[4],[7,…끝]]. 쉼표마다 한 묶음 (나누기에서는 묶음마다 파일 하나).
 * 끝에서 셀 때는 "-2" 처럼 쓰지 않고 "end"/"끝" 을 쓴다: "3-끝".
 */
export function parseRanges(s: string, total: number): number[][] {
	const out: number[][] = [];
	for (const part of s.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)) {
		const m = /^(\d+|끝|end)?\s*(?:(-|~)\s*(\d+|끝|end)?)?$/i.exec(part);
		if (!m || (!m[1] && !m[2])) throw new Error(`"${part}" 를 쪽 범위로 읽지 못했습니다 (예: 1-3, 5, 8-끝)`);
		const num = (x: string | undefined, dflt: number) => (x === undefined ? dflt : /^(끝|end)$/i.test(x) ? total : +x);
		const a = num(m[1], 1);
		const b = m[2] ? num(m[3], total) : a;
		if (a < 1 || b < 1 || a > total || b > total) throw new Error(`"${part}": 쪽은 1~${total} 사이여야 합니다`);
		const step = a <= b ? 1 : -1;
		const g: number[] = [];
		for (let i = a; step > 0 ? i <= b : i >= b; i += step) g.push(i - 1);
		out.push(g);
	}
	if (!out.length) throw new Error('쪽 범위를 적어 주세요');
	return out;
}
/** n 쪽씩 나누기 */
export function chunks(total: number, n: number): number[][] {
	const out: number[][] = [];
	for (let i = 0; i < total; i += n) out.push(Array.from({ length: Math.min(n, total - i) }, (_, k) => i + k));
	return out;
}
/** 묶음 → "3-5" 같은 이름 */
export function rangeLabel(g: number[]): string {
	if (!g.length) return '';
	const contiguous = g.every((x, i) => i === 0 || x === g[i - 1] + 1);
	return contiguous && g.length > 1 ? `${g[0] + 1}-${g[g.length - 1] + 1}` : g.map((x) => x + 1).join('_');
}

// ── 그림 → PDF ──
export type ImageFit = 'image' | 'a4' | 'letter';
const PAPER: Record<Exclude<ImageFit, 'image'>, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };

/** 그림(JPEG·PNG 바이트) 한 장 → 한 쪽. 'image' 는 그림 크기 그대로(96dpi), 용지는 여백 안에 맞추고 가로 그림이면 가로 용지 */
export async function imagePage(out: PDFDocument, bytes: Uint8Array, kind: 'jpg' | 'png', fit: ImageFit, margin = 28): Promise<void> {
	const img = kind === 'jpg' ? await out.embedJpg(bytes) : await out.embedPng(bytes);
	const w = img.width * 0.75,
		h = img.height * 0.75; // px → pt (96dpi)
	if (fit === 'image') {
		const page = out.addPage([w, h]);
		page.drawImage(img, { x: 0, y: 0, width: w, height: h });
		return;
	}
	let [pw, ph] = PAPER[fit];
	if (w > h) [pw, ph] = [ph, pw];
	const s = Math.min((pw - 2 * margin) / w, (ph - 2 * margin) / h, 1);
	const page = out.addPage([pw, ph]);
	page.drawImage(img, { x: (pw - w * s) / 2, y: (ph - h * s) / 2, width: w * s, height: h * s });
}

/** 그림 바이트의 종류 (pdf-lib 가 바로 넣을 수 있는 것만) */
export function imageKind(b: Uint8Array): 'jpg' | 'png' | null {
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
	if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
	return null;
}

/** 그림 한 장짜리 PDF (원본 목록에 그림을 PDF 처럼 넣으려고) */
export async function imageDoc(bytes: Uint8Array, kind: 'jpg' | 'png', fit: ImageFit): Promise<PDFDocument> {
	const d = await PDFDocument.create();
	await imagePage(d, bytes, kind, fit);
	return d;
}

/** 받기 파일 이름 */
export function outName(base: string, suffix = ''): string {
	return (base.replace(/\.(pdf|png|jpe?g|webp|gif)$/i, '') || 'document') + suffix + '.pdf';
}
