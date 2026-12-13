/**
 * OCR 모델 받기·저장·워커 실행. 글자 인식 페이지(/ocr)와 이미지 편집기의 민감정보 자동 가리기가 같이 쓴다.
 * 모델은 IndexedDB 에 같은 키로 저장하므로 한쪽에서 받으면 다른 쪽은 다시 받지 않는다.
 */
import { getModel, putModel, deleteModel, listModels, download, type Progress } from './model-cache.js';
import type { OcrReq, OcrRes } from './ocr.worker';

export type { OcrLine, OcrPiece } from './ocr.worker';
export type { Progress };

// PaddleOCR PP-OCRv5 mobile (Apache-2.0). 커밋을 고정하고 SHA-256 으로 확인한다
export const OCR_MODELS = [
	{ id: 'ocr-det-ppocrv5-mobile', label: '글자 영역 찾기 (PP-OCRv5 mobile det)', url: 'https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx', sha256: 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d', size: 4826518 },
	{ id: 'ocr-rec-korean-ppocrv5-mobile', label: '한국어·영어 인식 (korean PP-OCRv5 mobile rec)', url: 'https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx/resolve/5c6f574b8e2230adf4287b33e736d71b9fabd28e/inference.onnx', sha256: '92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08', size: 13418787 }
];
export const OCR_TOTAL = OCR_MODELS.reduce((a, m) => a + m.size, 0);

export type OcrResult = Extract<OcrRes, { type: 'result' }>;
export type OcrHooks = {
	/** 'download': 받는 중, 'prepare': 워커에 모델 올리는 중 */
	phase?: (p: 'download' | 'prepare') => void;
	progress?: (p: Progress) => void;
	/** 모델은 받았지만 저장하지 못했을 때 (다음에 다시 받아야 함) */
	warn?: (msg: string) => void;
};

export async function ocrModelsCached(): Promise<boolean> {
	const keys = await listModels().catch(() => [] as string[]);
	return OCR_MODELS.every((m) => keys.includes(m.id));
}

export async function deleteOcrModels(): Promise<void> {
	for (const m of OCR_MODELS) await deleteModel(m.id).catch(() => {});
}

export class OcrEngine {
	ready = false;
	private worker: Worker | null = null;
	private loading: Promise<void> | null = null;

	private call(req: OcrReq, transfer: Transferable[] = [], onRun?: (done: number, total: number) => void): Promise<OcrRes> {
		this.worker ??= new Worker(new URL('./ocr.worker.ts', import.meta.url), { type: 'module' });
		const w = this.worker;
		return new Promise((res, rej) => {
			w.onmessage = (e: MessageEvent<OcrRes>) => {
				const d = e.data;
				if (d.type === 'progress') onRun?.(d.done, d.total);
				else if (d.type === 'error') rej(new Error(d.message));
				else res(d);
			};
			w.onerror = (e) => rej(new Error(e.message || '워커 오류'));
			w.postMessage(req, transfer);
		});
	}

	/** 모델을 (없으면 받아서) 워커에 올린다. 여러 번 불러도 한 번만 한다 */
	prepare(hooks: OcrHooks = {}, signal?: AbortSignal): Promise<void> {
		if (this.ready) return Promise.resolve();
		this.loading ??= this.load(hooks, signal).finally(() => (this.loading = null));
		return this.loading;
	}

	private async load(hooks: OcrHooks, signal?: AbortSignal) {
		const bufs: ArrayBuffer[] = [];
		let done = 0;
		for (const m of OCR_MODELS) {
			let data = await getModel(m.id).catch(() => undefined);
			if (!data) {
				hooks.phase?.('download');
				const base = done;
				data = await download(m.url, m.sha256, m.size, (p) => hooks.progress?.({ loaded: base + p.loaded, total: OCR_TOTAL }), signal);
				await putModel(m.id, data).catch(() => hooks.warn?.('모델을 저장하지 못했습니다 (저장 공간 부족 등). 다음에 다시 받아야 합니다.'));
			}
			done += m.size;
			bufs.push(data);
		}
		hooks.phase?.('prepare');
		const { KOREAN_DICT } = await import('./ocr-dict-ko.js');
		await this.call({ type: 'load', det: bufs[0], rec: bufs[1], dict: KOREAN_DICT }, bufs);
		this.ready = true;
	}

	/** image 는 워커로 넘어가므로(transfer) 부른 뒤에는 쓸 수 없다 */
	async run(image: ImageBitmap, keepIndent = false, onRun?: (done: number, total: number) => void): Promise<OcrResult> {
		if (!this.ready) throw new Error('모델이 준비되지 않았습니다');
		const r = await this.call({ type: 'run', image, keepIndent }, [image], onRun);
		if (r.type !== 'result') throw new Error('예상하지 못한 응답');
		return r;
	}

	dispose() {
		this.worker?.terminate();
		this.worker = null;
		this.ready = false;
	}
}
