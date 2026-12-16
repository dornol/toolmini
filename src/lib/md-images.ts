// Markdown 속 그림을 함께 올린 파일과 짝짓기 (md-to-pdf)
// 미리보기 iframe 은 srcdoc 이라 상대 경로가 이 사이트 주소로 풀린다: 그대로 두면 엉뚱한 요청이 나가므로
// 웹 주소·data·blob 이 아닌 그림은 모두 올린 파일에서 찾고, 없으면 「없는 그림」 표시로 바꾼다.

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
export const MD_EXT = /\.(md|markdown|txt)$/i;

/** 바로 불러와도 되는 주소: http(s), 프로토콜 생략(//), data:image, blob: */
export function isDirect(src: string): boolean {
	return /^(?:https?:)?\/\//i.test(src) || /^data:image\//i.test(src) || /^blob:/i.test(src);
}

/** 'a/./b/../c.png' → 'a/c.png'. 앞의 '/' 와 './' 는 떼고, 루트 위로 넘치는 '..' 는 버린다 */
export function normalizePath(p: string): string {
	const out: string[] = [];
	for (const part of p.replace(/\\/g, '/').split('/')) {
		if (!part || part === '.') continue;
		if (part === '..') out.pop();
		else out.push(part);
	}
	return out.join('/');
}

/** 'docs/guide/README.md' → 'docs/guide/' */
export function dirOf(path: string): string {
	const p = normalizePath(path);
	const i = p.lastIndexOf('/');
	return i < 0 ? '' : p.slice(0, i + 1);
}

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/** 그림 주소에서 찾아볼 경로 후보: 원문과 %XX 를 푼 것 (쿼리·해시 제거) */
function variants(src: string): string[] {
	const raw = src.trim().replace(/[?#].*$/, '');
	const out = [raw];
	try {
		const dec = decodeURIComponent(raw);
		if (dec !== raw) out.push(dec);
	} catch {
		/* '100%.png' 처럼 풀 수 없는 % 는 원문만 */
	}
	return out;
}

/**
 * 올린 파일 경로 목록에서 그림 주소에 맞는 것을 찾는다. 없으면 null.
 * 1) md 파일 위치 기준 경로, 2) 올린 파일 최상위 기준 경로, 3) 경로 끝부분이 같은 것, 4) 파일 이름만 같은 것
 * (대소문자는 정확히 맞는 것이 없을 때만 무시)
 */
export function resolveImage(src: string, paths: readonly string[], baseDir = ''): string | null {
	if (!paths.length || isDirect(src)) return null;
	const norm = paths.map((p) => normalizePath(p));
	const find = (pred: (p: string) => boolean) => {
		const i = norm.findIndex(pred);
		return i < 0 ? null : paths[i];
	};
	for (const v of variants(src)) {
		if (!v) continue;
		const rooted = v.startsWith('/');
		const cands = [...new Set([rooted ? '' : normalizePath(baseDir + v), normalizePath(v)].filter(Boolean))];
		const tail = normalizePath(v);
		const name = baseName(tail);
		for (const ci of [false, true]) {
			const eq = (a: string, b: string) => (ci ? a.toLowerCase() === b.toLowerCase() : a === b);
			const ends = (p: string, t: string) => (ci ? p.toLowerCase() : p).endsWith('/' + (ci ? t.toLowerCase() : t));
			for (const c of cands) {
				const hit = find((p) => eq(p, c));
				if (hit) return hit;
			}
			const byTail = find((p) => tail.includes('/') && ends(p, tail));
			if (byTail) return byTail;
			const byName = name ? find((p) => eq(baseName(p), name)) : null;
			if (byName) return byName;
		}
	}
	return null;
}

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Obsidian 식 그림 넣기 `![[a.png]]`, `![[img/a b.png|300]]`, `![[a.png|300x200]]` (marked 확장).
 * 그림 확장자가 아닌 `![[노트]]` 는 건드리지 않는다. 코드 블록·코드 안은 marked 가 알아서 피한다.
 */
export const wikiImages = {
	extensions: [
		{
			name: 'wikiImage',
			level: 'inline' as const,
			start(src: string) {
				const i = src.indexOf('![[');
				return i < 0 ? undefined : i;
			},
			tokenizer(src: string) {
				const m = /^!\[\[([^\]|\n]+?)(?:\|(\d+)(?:x(\d+))?)?\]\]/.exec(src);
				if (!m || !IMAGE_EXT.test(m[1].trim())) return undefined;
				return { type: 'wikiImage', raw: m[0], href: m[1].trim(), width: m[2], height: m[3] };
			},
			renderer(t: { href?: string; width?: string; height?: string }) {
				const href = t.href ?? '';
				const size = (t.width ? ` width="${t.width}"` : '') + (t.height ? ` height="${t.height}"` : '');
				return `<img src="${escAttr(href)}" alt="${escAttr(baseName(href))}"${size}>`;
			}
		}
	]
};

export type ImageReport = { found: number; missing: string[]; remote: number };

/**
 * root 안의 <img> 주소를 바꾼다. 아직 문서에 붙지 않은(불러오기 전) 노드에 써야 엉뚱한 요청이 안 나간다.
 * urlFor: 올린 파일 경로 → 쓸 주소(blob:). 못 찾은 그림은 <span class="img-missing"> 로 바꾼다.
 */
export function rewriteImages(root: ParentNode, paths: readonly string[], baseDir: string, urlFor: (path: string) => string): ImageReport {
	const report: ImageReport = { found: 0, missing: [], remote: 0 };
	for (const img of [...root.querySelectorAll('img')]) {
		img.removeAttribute('srcset');
		const src = img.getAttribute('src') ?? '';
		if (isDirect(src)) {
			if (!/^(data|blob):/i.test(src)) report.remote++;
			continue;
		}
		const hit = src ? resolveImage(src, paths, baseDir) : null;
		if (hit) {
			img.setAttribute('src', urlFor(hit));
			img.setAttribute('data-path', hit);
			report.found++;
			continue;
		}
		const label = (() => {
			try {
				return decodeURIComponent(src);
			} catch {
				return src;
			}
		})() || '(주소 없음)';
		const span = img.ownerDocument.createElement('span');
		span.className = 'img-missing';
		span.textContent = `없는 그림: ${label}`;
		img.replaceWith(span);
		if (!report.missing.includes(label)) report.missing.push(label);
	}
	return report;
}

/** 파일 → data: 주소 (HTML 저장 때 그림을 파일 하나에 담기) */
export function toDataUrl(file: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(String(r.result));
		r.onerror = () => reject(r.error);
		r.readAsDataURL(file);
	});
}

/** 그림이 다 불러와질 때까지(실패 포함) 기다린다. 너무 오래 걸리면 ms 뒤에 그냥 넘어간다 */
export function imagesSettled(root: ParentNode, ms = 10000): Promise<void> {
	const waits = [...root.querySelectorAll('img')]
		.filter((img) => !img.complete)
		.map((img) => new Promise<void>((res) => {
			img.addEventListener('load', () => res(), { once: true });
			img.addEventListener('error', () => res(), { once: true });
		}));
	if (!waits.length) return Promise.resolve();
	return Promise.race([Promise.all(waits).then(() => {}), new Promise<void>((res) => setTimeout(res, ms))]);
}
