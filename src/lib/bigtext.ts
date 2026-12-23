// 큰 입력: 줄이 아주 많은 글은 Chromium 의 textarea 가 그리는 데만 몇 초~몇십 초 걸린다
// (빈 textarea 에 2만 줄 1.4~3.4초, 4만 줄 5~7초, 8만 줄 34~56초 — Firefox·WebKit 은 4만 줄 0.1초, tests/fixtures/bigui).
// 이 한도를 넘으면 BigText.svelte 가 입력칸을 감추고 요약을 보인다 (값과 결과 계산은 그대로)

/** 줄 수 한도: Chromium 에서 1초 남짓 */
export const BIG_LINES = 10000;
/** 글자 수 한도: 한 줄짜리 큰 JSON 도 이쯤이면 붙여 넣기·저장이 무겁다 */
export const BIG_CHARS = 8_000_000;

/** 한도를 넘는지 (줄은 한도까지만 센다) */
export function isBig(s: string): boolean {
	if (s.length > BIG_CHARS) return true;
	if (s.length < BIG_LINES) return false;
	let n = 0;
	for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) if (++n >= BIG_LINES) return true;
	return false;
}

/** 줄 수 (끝의 줄바꿈 하나는 줄로 치지 않음) */
export function lineCount(s: string): number {
	if (!s) return 0;
	let n = 1;
	for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) n++;
	return s.endsWith('\n') ? n - 1 : n;
}

/** 앞의 몇 줄 (한 줄이 아주 길면 자른다) */
export function head(s: string, lines = 20, width = 300): string {
	const out: string[] = [];
	let at = 0;
	while (out.length < lines && at < s.length) {
		let e = s.indexOf('\n', at);
		if (e < 0) e = s.length;
		const l = s.slice(at, Math.min(e, at + width));
		out.push(e - at > width ? l + '…' : l);
		at = e + 1;
	}
	return out.join('\n');
}

/** 선택한 곳에 붙여 넣은 결과 */
export const splice = (s: string, start: number, end: number, t: string) => s.slice(0, start) + t + s.slice(end);

/** UTF-8 바이트 수 (TextEncoder 로 8MB 를 다시 만들지 않고 셈. 짝 없는 서로게이트는 TextEncoder 처럼 U+FFFD 3바이트) */
export function utf8Bytes(s: string): number {
	let b = 0;
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c < 0x80) b += 1;
		else if (c < 0x800) b += 2;
		else if (c >= 0xd800 && c < 0xdc00) {
			const d = s.charCodeAt(i + 1);
			if (d >= 0xdc00 && d < 0xe000) {
				b += 4;
				i++;
			} else b += 3;
		} else b += 3;
	}
	return b;
}

export function sizeLabel(s: string): string {
	const b = utf8Bytes(s);
	return b < 1024 * 1024 ? `${(b / 1024).toFixed(1)}KB` : `${(b / 1024 / 1024).toFixed(1)}MB`;
}
