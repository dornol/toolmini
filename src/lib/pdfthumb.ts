// PDF 쪽 미리보기 그림: pdf.js(Apache-2.0)를 처음 쓸 때만 불러오고, 그리기는 pdf.js 워커에서 한다.
type PdfJs = typeof import('pdfjs-dist');
type Doc = Awaited<ReturnType<PdfJs['getDocument']>['promise']>;
let lib: Promise<PdfJs> | null = null;

function load(): Promise<PdfJs> {
	lib ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([p, w]) => {
		p.GlobalWorkerOptions.workerSrc = w.default;
		return p;
	});
	lib.catch(() => (lib = null));
	return lib;
}

type Task = ReturnType<PdfJs['getDocument']>;
const docs = new Map<string, Promise<Doc>>();
const tasks = new Map<string, Promise<Task>>();

/** 원본 하나를 pdf.js 로 연다 (원본 id 마다 한 번) */
export function openThumbDoc(id: string, bytes: Uint8Array, password?: string): Promise<Doc> {
	let d = docs.get(id);
	if (!d) {
		// pdf.js 는 받은 버퍼를 워커로 넘겨 비우므로 복사본을 준다
		const t = load().then((p) => p.getDocument({ data: bytes.slice(), password }));
		tasks.set(id, t);
		d = t.then((x) => x.promise);
		docs.set(id, d);
	}
	return d;
}

export async function closeThumbDoc(id: string) {
	const t = tasks.get(id);
	docs.delete(id);
	tasks.delete(id);
	if (t) await (await t.catch(() => null))?.destroy();
}

/** 쪽(0부터)을 가로 width px 정도의 PNG 로. 쪽에 저장된 돌림은 반영하고, 더 돌리는 것은 화면에서 CSS 로 */
export async function renderThumb(id: string, index: number, width = 160): Promise<Blob> {
	const d = docs.get(id);
	if (!d) throw new Error('원본이 열려 있지 않습니다');
	const page = await (await d).getPage(index + 1);
	const v1 = page.getViewport({ scale: 1 });
	const scale = Math.min(4, (width * (globalThis.devicePixelRatio || 1)) / v1.width);
	const vp = page.getViewport({ scale });
	const canvas = document.createElement('canvas');
	canvas.width = Math.ceil(vp.width);
	canvas.height = Math.ceil(vp.height);
	await page.render({ canvas, viewport: vp, background: '#ffffff' }).promise;
	page.cleanup();
	return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('미리보기를 만들지 못했습니다'))), 'image/png'));
}
