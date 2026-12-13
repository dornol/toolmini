/// <reference lib="webworker" />
/** OCR 워커: 글자 영역 찾기·인식이 화면을 멈추지 않게 */
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import * as O from '#lib/ocr.js';

ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };
// 변환된 모델이 쓰지 않는 값마다 경고를 남겨 콘솔이 넘친다
ort.env.logLevel = 'error';

export type OcrReq = { type: 'load'; det: ArrayBuffer; rec: ArrayBuffer; dict: string[] } | { type: 'run'; image: ImageBitmap; keepIndent: boolean };
export type OcrLine = { text: string; score: number; quad: O.Point[] };
/** 글자 영역 하나 (검출 상자 단위). box 는 기울기까지 담은 사각형 */
export type OcrPiece = OcrLine & { box: O.RotRect };
export type OcrRes =
	| { type: 'loaded'; ms: number }
	| { type: 'progress'; done: number; total: number }
	| { type: 'result'; text: string; lines: OcrLine[]; pieces: OcrPiece[]; detMs: number; recMs: number }
	| { type: 'error'; message: string };

let det: ort.InferenceSession | null = null;
let rec: ort.InferenceSession | null = null;
let dict: string[] = [];

const post = (m: OcrRes) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<OcrReq>) => {
	const msg = e.data;
	try {
		if (msg.type === 'load') {
			const t = performance.now();
			const opt: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 };
			det = await ort.InferenceSession.create(new Uint8Array(msg.det), opt);
			rec = await ort.InferenceSession.create(new Uint8Array(msg.rec), opt);
			dict = msg.dict;
			post({ type: 'loaded', ms: performance.now() - t });
			return;
		}
		if (!det || !rec) throw new Error('모델이 로드되지 않았습니다');
		post(await run(msg.image, msg.keepIndent));
	} catch (err) {
		post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
	}
};

async function run(img: ImageBitmap, keepIndent: boolean): Promise<OcrRes> {
	const W = img.width, H = img.height;
	// 1) 글자 영역
	const t0 = performance.now();
	const size = O.detSize(W, H);
	const c = new OffscreenCanvas(size.w, size.h);
	const g = c.getContext('2d', { willReadFrequently: true })!;
	g.fillStyle = '#fff';
	g.fillRect(0, 0, size.w, size.h);
	g.drawImage(img, 0, 0, size.w, size.h);
	const px = g.getImageData(0, 0, size.w, size.h).data;
	const out = await det!.run({ [det!.inputNames[0]]: new ort.Tensor('float32', O.detTensor(px, size.w, size.h), [1, 3, size.h, size.w]) });
	const prob = out[det!.outputNames[0]];
	const [ph, pw] = prob.dims.slice(-2) as number[];
	const boxes = O.dbBoxes(prob.data as Float32Array, pw, ph, pw / W, ph / H, W, H);
	const detMs = performance.now() - t0;

	// 2) 영역마다 바로 세워 잘라서 인식
	const t1 = performance.now();
	const pieces: (O.Piece & { quad: O.Point[] })[] = [];
	const src = new OffscreenCanvas(W, H);
	src.getContext('2d')!.drawImage(img, 0, 0);
	for (let i = 0; i < boxes.length; i++) {
		const b = boxes[i];
		let cw = Math.max(1, Math.round(b.w)), ch = Math.max(1, Math.round(b.h));
		let angle = b.angle;
		// 세로로 긴 영역(세로 글줄)은 90° 돌려 가로로
		if (ch > cw * 1.5) {
			[cw, ch] = [ch, cw];
			angle += Math.PI / 2;
		}
		const { w: rw, padded } = O.recWidth(cw, ch);
		const crop = new OffscreenCanvas(rw, O.REC_H);
		const cg = crop.getContext('2d', { willReadFrequently: true })!;
		cg.fillStyle = '#fff';
		cg.fillRect(0, 0, rw, O.REC_H);
		cg.imageSmoothingQuality = 'high';
		cg.setTransform(rw / cw, 0, 0, O.REC_H / ch, rw / 2, O.REC_H / 2);
		cg.rotate(-angle);
		cg.drawImage(src, -b.cx, -b.cy);
		const data = cg.getImageData(0, 0, rw, O.REC_H).data;
		const r = await rec!.run({ [rec!.inputNames[0]]: new ort.Tensor('float32', O.recTensor(data, rw, padded), [1, 3, O.REC_H, padded]) });
		const o = r[rec!.outputNames[0]];
		const [T, C] = o.dims.slice(-2) as number[];
		const { text, score } = O.ctcDecode(o.data as Float32Array, T, C, dict);
		if (text.trim() && score > 0.5) pieces.push({ text, score, box: b, quad: O.rectCorners(b) });
		if (i % 4 === 3) post({ type: 'progress', done: i + 1, total: boxes.length });
	}
	const recMs = performance.now() - t1;
	const { text, lines } = O.assemble(pieces, keepIndent);
	return {
		type: 'result',
		text,
		lines: lines.map((l) => ({ text: l.text, score: l.pieces.reduce((a, p) => a + p.score, 0) / l.pieces.length, quad: unionQuad(l.pieces.map((p) => O.rectCorners(p.box))) })),
		pieces: pieces.map((p) => ({ text: p.text, score: p.score, quad: p.quad, box: p.box })),
		detMs,
		recMs
	};
}

function unionQuad(quads: O.Point[][]): O.Point[] {
	const xs = quads.flat().map((p) => p.x), ys = quads.flat().map((p) => p.y);
	const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
	return [
		{ x: x0, y: y0 },
		{ x: x1, y: y0 },
		{ x: x1, y: y1 },
		{ x: x0, y: y1 }
	];
}
