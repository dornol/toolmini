/**
 * 원본처럼 보기: rhwp(Rust → WebAssembly, MIT)로 쪽을 SVG 로 그린다. wasm 이 커서(약 29MB, gzip 11MB)
 * 이 워커는 "원본 보기"를 열 때만 만든다. 큰 문서도 화면이 멈추지 않게 워커에서 돈다.
 */
import init, { HwpDocument } from '@rhwp/core';
import wasmUrl from '@rhwp/core/rhwp_bg.wasm?url';

export type PageInfo = { width: number; height: number };
export type RenderReq = { type: 'open'; bytes: Uint8Array } | { type: 'page'; n: number } | { type: 'close' };
export type RenderRes =
	| { type: 'opened'; pages: PageInfo[]; ms: number }
	| { type: 'page'; n: number; svg: string; ms: number }
	| { type: 'error'; message: string; stage: 'load' | 'open' | 'page'; n?: number };

// 줄바꿈·양쪽 정렬을 맞추려면 글자 폭이 필요하다 (rhwp README: wasm 초기화 전에 등록)
const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
let lastFont = '';
(globalThis as unknown as { measureTextWidth: (font: string, text: string) => number }).measureTextWidth = (font, text) => {
	if (font !== lastFont) {
		ctx.font = font;
		lastFont = font;
	}
	return ctx.measureText(text).width;
};

let ready: Promise<unknown> | null = null;
let doc: HwpDocument | null = null;

const post = (m: RenderRes) => (self as unknown as Worker).postMessage(m);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

self.onmessage = async (e: MessageEvent<RenderReq>) => {
	const m = e.data;
	if (m.type === 'close') {
		doc?.free();
		doc = null;
		return;
	}
	try {
		ready ??= init({ module_or_path: wasmUrl });
		await ready;
	} catch (err) {
		ready = null;
		return post({ type: 'error', stage: 'load', message: msg(err) });
	}
	if (m.type === 'open') {
		const t = performance.now();
		try {
			doc?.free();
			doc = new HwpDocument(m.bytes);
			const pages: PageInfo[] = [];
			for (let i = 0; i < doc.pageCount(); i++) {
				const info = JSON.parse(doc.getPageInfo(i)) as PageInfo;
				pages.push({ width: info.width, height: info.height });
			}
			post({ type: 'opened', pages, ms: performance.now() - t });
		} catch (err) {
			doc = null;
			post({ type: 'error', stage: 'open', message: msg(err) });
		}
	} else if (m.type === 'page') {
		if (!doc) return;
		const t = performance.now();
		try {
			post({ type: 'page', n: m.n, svg: doc.renderPageSvg(m.n), ms: performance.now() - t });
		} catch (err) {
			post({ type: 'error', stage: 'page', n: m.n, message: msg(err) });
		}
	}
};
