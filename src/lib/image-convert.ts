// 여러 장 변환(ImageConvertPanel): 브라우저가 디코딩한 그림을 캔버스에 그려 PNG·JPG·WebP·AVIF 로 다시 인코딩한다.
// 크기 계산과 인코딩을 컴포넌트 밖에 두어 Chromium·Firefox·WebKit 에서 그대로 시험한다 (tests/fixtures/imageconv).

export const FORMATS = [
	{ mime: 'image/png', ext: 'png', label: 'PNG' },
	{ mime: 'image/jpeg', ext: 'jpg', label: 'JPG' },
	{ mime: 'image/webp', ext: 'webp', label: 'WebP' },
	{ mime: 'image/avif', ext: 'avif', label: 'AVIF' }
] as const;

export type Resize = 'none' | 'scale' | 'width' | 'height';
export type ConvertOptions = { format: string; quality: number; resize: Resize; scale: number; target: number; bg: string };

/** 이 브라우저의 캔버스가 인코딩할 수 있는 포맷 (못 하면 PNG 로 돌려준다) */
export function supportedFormats(): string[] {
	const c = document.createElement('canvas');
	c.width = c.height = 1;
	return FORMATS.map((f) => f.mime).filter((m) => c.toDataURL(m).startsWith(`data:${m}`));
}

/** 크기 정보가 없는 그림(0×0 인 SVG)은 target 정사각형 */
export function targetSize(w: number, h: number, o: Pick<ConvertOptions, 'resize' | 'scale' | 'target'>): { w: number; h: number } {
	if (!w || !h) return { w: o.target, h: o.target };
	switch (o.resize) {
		case 'scale':
			return { w: Math.max(1, Math.round((w * o.scale) / 100)), h: Math.max(1, Math.round((h * o.scale) / 100)) };
		case 'width':
			return { w: o.target, h: Math.max(1, Math.round((h * o.target) / w)) };
		case 'height':
			return { w: Math.max(1, Math.round((w * o.target) / h)), h: o.target };
		default:
			return { w, h };
	}
}

export function loadImage(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error('이 브라우저에서 디코딩할 수 없는 이미지입니다.'));
		img.src = src;
	});
}

/**
 * SVG 의 루트에 width·height 가 없으면 viewBox 로 채운다. 크기 없는 SVG 를 브라우저마다 다르게 그리기 때문이다:
 * Chromium·WebKit 은 viewBox 비율의 150px 높이, Firefox 는 naturalWidth 를 300×300 으로 알려 주고는 300×150 상자에 그려 찌그러진다.
 * 퍼센트 크기도 viewBox 로 바꾼다. viewBox 도 없으면 그대로 둔다.
 */
export function sizeSvg(text: string): string {
	const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
	const root = doc.documentElement;
	if (root.nodeName !== 'svg' || doc.getElementsByTagName('parsererror').length) return text;
	const fixed = (v: string | null) => !!v && /^\s*[\d.]+(px)?\s*$/.test(v);
	if (fixed(root.getAttribute('width')) && fixed(root.getAttribute('height'))) return text;
	const vb = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
	if (vb.length !== 4 || !(vb[2] > 0) || !(vb[3] > 0)) return text;
	const w = root.getAttribute('width'), h = root.getAttribute('height');
	// 한쪽만 있으면 viewBox 비율로 다른 쪽을
	if (fixed(w)) root.setAttribute('height', String((parseFloat(w!) * vb[3]) / vb[2]));
	else if (fixed(h)) root.setAttribute('width', String((parseFloat(h!) * vb[2]) / vb[3]));
	else {
		root.setAttribute('width', String(vb[2]));
		root.setAttribute('height', String(vb[3]));
	}
	return new XMLSerializer().serializeToString(doc);
}

const isSvg = (f: Blob, name = (f as File).name ?? '') => f.type === 'image/svg+xml' || /\.svgz?$/i.test(name);

/** 파일을 그림으로 (SVG 는 sizeSvg 를 거쳐). 다 쓰면 url 을 revoke 할 것 */
export async function loadFile(file: Blob, name?: string): Promise<{ img: HTMLImageElement; url: string }> {
	const blob = isSvg(file, name) ? new Blob([sizeSvg(await file.text())], { type: 'image/svg+xml' }) : file;
	const url = URL.createObjectURL(blob);
	try {
		return { img: await loadImage(url), url };
	} catch (e) {
		URL.revokeObjectURL(url);
		throw e;
	}
}

/** 파일 → ImageBitmap (편집·배경 지우기). 바로 못 여는 꼴(SVG 등)은 <img> 를 거친다 */
export async function fileToBitmap(file: Blob, name?: string): Promise<ImageBitmap> {
	if (!isSvg(file, name)) {
		try {
			return await createImageBitmap(file);
		} catch {
			/* 아래로 */
		}
	}
	const { img, url } = await loadFile(file, name);
	try {
		return await createImageBitmap(img);
	} finally {
		URL.revokeObjectURL(url);
	}
}

/** 그림 하나를 바꾼다 (JPG 는 투명도가 없어 배경색을 먼저 칠한다) */
export async function convertImage(img: HTMLImageElement, o: ConvertOptions): Promise<{ blob: Blob; w: number; h: number }> {
	const { w, h } = targetSize(img.naturalWidth, img.naturalHeight, o);
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d')!;
	if (o.format === 'image/jpeg') {
		ctx.fillStyle = o.bg;
		ctx.fillRect(0, 0, w, h);
	}
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(img, 0, 0, w, h);
	const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, o.format, o.quality));
	if (!blob) throw new Error('인코딩 실패');
	// 캔버스는 못 만드는 포맷을 말없이 PNG 로 돌려준다 (AVIF 는 Chromium·Firefox·WebKit 모두 그렇다): 확장자만 바뀐 PNG 를 내지 않게
	if (blob.type !== o.format) throw new Error(`이 브라우저는 ${o.format.replace('image/', '').toUpperCase()} 로 저장할 수 없습니다 (${blob.type || '알 수 없음'} 로 나옴)`);
	return { blob, w, h };
}
