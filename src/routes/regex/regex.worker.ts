/// <reference lib="webworker" />
/**
 * 정규식 실행 전용 워커. 메인 스레드는 응답이 늦으면 이 워커를 terminate 해서
 * catastrophic backtracking으로 탭이 멈추는 것을 막는다.
 */

export type Req = { id: number; pattern: string; flags: string; text: string; replacement: string | null };
export type Group = { name?: string; value: string | undefined; start?: number; end?: number };
export type Match = { index: number; end: number; value: string; groups: Group[] };
export type Res =
	| { id: number; ok: true; matches: Match[]; truncated: boolean; replaced: string | null; split: string[]; ms: number }
	| { id: number; ok: false; error: string };

const LIMIT = 5000;

self.onmessage = (e: MessageEvent<Req>) => {
	const { id, pattern, flags, text, replacement } = e.data;
	const t = performance.now();
	try {
		// 그룹 위치를 얻기 위해 d(hasIndices) 플래그를 내부적으로 추가
		const re = new RegExp(pattern, flags.includes('d') ? flags : flags + 'd');
		const names = groupNames(re.source);
		const matches: Match[] = [];
		let truncated = false;
		const global = flags.includes('g') || flags.includes('y');

		const push = (m: RegExpExecArray) => {
			const groups: Group[] = [];
			for (let i = 1; i < m.length; i++) {
				const idx = m.indices?.[i];
				groups.push({ name: names[i], value: m[i], start: idx?.[0], end: idx?.[1] });
			}
			matches.push({ index: m.index, end: m.index + m[0].length, value: m[0], groups });
		};

		if (global) {
			const unicode = flags.includes('u') || flags.includes('v');
			let m: RegExpExecArray | null;
			while ((m = re.exec(text)) !== null) {
				push(m);
				if (m[0] === '') re.lastIndex = advance(text, re.lastIndex, unicode);
				if (matches.length >= LIMIT) {
					truncated = true;
					break;
				}
			}
		} else {
			const m = re.exec(text);
			if (m) push(m);
		}

		const plain = new RegExp(pattern, flags);
		const replaced = replacement === null ? null : text.replace(plain, replacement);
		const split = text.split(new RegExp(pattern, flags.replace(/[gy]/g, ''))).slice(0, 500);
		const res: Res = { id, ok: true, matches, truncated, replaced, split, ms: performance.now() - t };
		self.postMessage(res);
	} catch (err) {
		// 내부적으로 붙인 d 플래그가 메시지에 섞이지 않도록 사용자 플래그로 다시 만들어 본다
		let message = err instanceof Error ? err.message : String(err);
		try {
			new RegExp(pattern, flags);
		} catch (e2) {
			message = e2 instanceof Error ? e2.message : String(e2);
		}
		const res: Res = { id, ok: false, error: message };
		self.postMessage(res);
	}
};

/** 빈 매치에서 무한 루프 방지: u 플래그면 서로게이트 쌍을 건너뜀 */
function advance(s: string, i: number, unicode: boolean) {
	if (unicode && i < s.length) {
		const c = s.charCodeAt(i);
		if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) return i + 2;
	}
	return i + 1;
}

/** 캡처 그룹 번호 → 이름 (소스를 훑어 캡처 그룹 순서를 센다) */
function groupNames(src: string): Record<number, string> {
	const out: Record<number, string> = {};
	// 소스를 훑으며 캡처 그룹 순서를 센다 (이스케이프·문자 클래스·비캡처 그룹 제외)
	let n = 0;
	let inClass = false;
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (c === '\\') {
			i++;
			continue;
		}
		if (inClass) {
			if (c === ']') inClass = false;
			continue;
		}
		if (c === '[') inClass = true;
		else if (c === '(') {
			if (src[i + 1] !== '?') n++;
			else if (src[i + 2] === '<' && src[i + 3] !== '=' && src[i + 3] !== '!') {
				n++;
				const end = src.indexOf('>', i);
				out[n] = src.slice(i + 3, end);
			}
		}
	}
	return out;
}
