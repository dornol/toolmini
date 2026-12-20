/**
 * 깨진 한글(모지바케) 되돌리기.
 * "원래 인코딩 A 로 쓴 바이트를 B 로 잘못 읽었다" 고 가정하고, 글자를 B 로 다시 바이트로 만든 뒤 A 로 읽는다.
 * 두 번 깨진 경우(이중 인코딩)도 한 단계 더 되돌려 본다. 후보마다 한국어다운 정도로 점수를 매긴다.
 *
 * CP949(EUC-KR 확장) 인코더는 브라우저 TextDecoder('euc-kr') 로 표를 만들어 쓴다 (WHATWG 의 euc-kr = windows-949).
 */

export type Enc = 'utf-8' | 'cp949' | 'cp1252' | 'latin1';
export const ENC_LABEL: Record<Enc, string> = { 'utf-8': 'UTF-8', cp949: 'CP949 (EUC-KR)', cp1252: 'Windows-1252', latin1: 'ISO-8859-1' };

// ── 표 ──

let cp949Enc: Map<number, number> | null = null;
let cp949Dec: Map<number, number> | null = null;
let cp1252Enc: Map<number, number> | null = null;

function cp949Table() {
	if (cp949Enc) return cp949Enc;
	const dec = new TextDecoder('euc-kr');
	const m = new Map<number, number>();
	const pair = new Uint8Array(2);
	for (let lead = 0x81; lead <= 0xfe; lead++)
		for (let trail = 0x41; trail <= 0xfe; trail++) {
			pair[0] = lead;
			pair[1] = trail;
			const s = dec.decode(pair);
			if (s.length === 1 && s !== '�') {
				const c = s.charCodeAt(0);
				if (!m.has(c)) m.set(c, (lead << 8) | trail);
			}
		}
	cp949Enc = m;
	cp949Dec = new Map([...m].map(([c, v]) => [v, c]));
	return m;
}
function cp1252Table() {
	if (cp1252Enc) return cp1252Enc;
	const dec = new TextDecoder('windows-1252');
	const m = new Map<number, number>();
	for (let b = 0; b < 256; b++) m.set(dec.decode(Uint8Array.of(b)).charCodeAt(0), b);
	cp1252Enc = m;
	return m;
}

/** 문자열 → 바이트. 표현할 수 없는 글자가 있으면 null */
export function encode(s: string, enc: Enc): Uint8Array | null {
	if (enc === 'utf-8') return new TextEncoder().encode(s);
	const out: number[] = [];
	for (const ch of s) {
		const c = ch.codePointAt(0)!;
		if (c < 0x80) {
			out.push(c);
			continue;
		}
		if (enc === 'latin1') {
			if (c > 0xff) return null;
			out.push(c);
		} else if (enc === 'cp1252') {
			const b = cp1252Table().get(c);
			if (b === undefined) return null;
			out.push(b);
		} else {
			const v = cp949Table().get(c);
			if (v === undefined) return null;
			out.push(v >> 8, v & 0xff);
		}
	}
	return Uint8Array.from(out);
}

/** 바이트 → 문자열. 잘못된 바이트는 U+FFFD 로 (몇 개인지 센다) */
export function decode(b: Uint8Array, enc: Enc): string {
	if (enc === 'latin1') return String.fromCharCode(...b);
	if (enc === 'cp949') {
		// 잘못된 바이트는 한 바이트씩 � 로 (Java MS949·Windows·Python 과 같은 방식. 브라우저 TextDecoder 는 두 바이트를 함께 버린다)
		cp949Table();
		let out = '';
		for (let i = 0; i < b.length; i++) {
			if (b[i] < 0x80) {
				out += String.fromCharCode(b[i]);
				continue;
			}
			const c = i + 1 < b.length ? cp949Dec!.get((b[i] << 8) | b[i + 1]) : undefined;
			if (c !== undefined) {
				out += String.fromCharCode(c);
				i++;
			} else out += '\ufffd';
		}
		return out;
	}
	return new TextDecoder(enc).decode(b);
}

// ── 한국어다운 정도 ──

/** KS X 1001 완성형 2,350자(자주 쓰는 글자)인지 */
export function isCommonHangul(c: number): boolean {
	if (c < 0xac00 || c > 0xd7a3) return false;
	const v = cp949Table().get(c);
	if (v === undefined) return false;
	const lead = v >> 8, trail = v & 0xff;
	return lead >= 0xb0 && lead <= 0xc8 && trail >= 0xa1;
}

export type Score = { score: number; hangul: number; rare: number; replaced: number; latin: number; length: number };

/** 높을수록 정상 한국어(+영문)다움 */
export function score(s: string): Score {
	let hangul = 0, rare = 0, replaced = 0, latin = 0, ascii = 0, other = 0, control = 0, length = 0;
	for (const ch of s) {
		const c = ch.codePointAt(0)!;
		length++;
		if (c === 0xfffd) replaced++;
		else if (c >= 0xac00 && c <= 0xd7a3) isCommonHangul(c) ? hangul++ : rare++;
		else if (c >= 0x3131 && c <= 0x318e) hangul += 0.5; // 자모
		else if (c >= 0x20 && c < 0x7f) ascii++;
		else if (c === 0x0a || c === 0x0d || c === 0x09) ascii++;
		else if (c < 0x20 || (c >= 0x80 && c < 0xa0)) control++;
		else if (c >= 0xa0 && c < 0x250) latin++;
		else if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3040 && c <= 0x30ff)) other += 0.4; // 한자·가나는 정상 글에도 나온다
		else if (c === 0x2018 || c === 0x2019 || c === 0x201c || c === 0x201d || c === 0x2026 || c === 0x2013 || c === 0x2014 || c === 0xb7 || c === 0x2022) other += 0.5;
		else other++;
	}
	const n = Math.max(1, length);
	const sc = (hangul * 2 + ascii * 0.6 - rare * 1.5 - replaced * 3 - latin * 1.2 - control * 3 - other * 0.8) / n;
	return { score: sc, hangul, rare, replaced, latin, length };
}

// ── 되돌리기 ──

export type Step = { wrote: Enc; read: Enc };
export type Candidate = { text: string; steps: Step[]; score: Score; lossy: boolean };

/** 한 번 되돌리기: s 가 "wrote 로 쓴 것을 read 로 읽은 결과" 라면 원래 글은? */
export function undo(s: string, step: Step): string | null {
	const bytes = encode(s, step.read);
	if (!bytes) return null;
	return decode(bytes, step.wrote);
}

/** 한국에서 흔한 잘못: (원래 쓴 인코딩, 잘못 읽은 인코딩) */
export const STEPS: Step[] = [
	{ wrote: 'utf-8', read: 'cp1252' },
	{ wrote: 'utf-8', read: 'latin1' },
	{ wrote: 'utf-8', read: 'cp949' },
	{ wrote: 'cp949', read: 'cp1252' },
	{ wrote: 'cp949', read: 'latin1' },
	{ wrote: 'cp949', read: 'utf-8' }
];

export function repair(input: string, max = 6): Candidate[] {
	const s = input.replace(/\r\n/g, '\n');
	if (!s) return [];
	const base = score(s);
	// 정상 라틴 글자(café)는 하나씩 떨어져 있고, 깨진 글자는 2~3개씩 붙어 나온다
	const clustered = latinClustered(s);
	const lossyInput = s.includes('\ufffd');
	const seen = new Map<string, Candidate>();
	const add = (text: string, steps: Step[]) => {
		if (text === s) return;
		const prev = seen.get(text);
		const c: Candidate = { text, steps, score: score(text), lossy: text.includes('�') };
		if (!prev || prev.steps.length > steps.length) seen.set(text, c);
	};
	// CP949 를 UTF-8 로 읽고도 손실이 없는 경우는 거의 없다(거의 늘 � 가 생김): 되돌리기 후보에서는 뺀다
	const steps = STEPS.filter((st) => !(st.wrote === 'cp949' && st.read === 'utf-8'));
	for (const st of steps) {
		// "�" 가 있는 글을 UTF-8 로 되돌리면 버려진 바이트 자리가 쓰레기(占)가 된다
		if (lossyInput && st.read === 'utf-8') continue;
		if ((st.read === 'cp1252' || st.read === 'latin1' || st.read === 'utf-8') && !clustered) continue;
		const one = undo(s, st);
		if (one === null) continue;
		add(one, [st]);
		// 이중으로 깨진 경우: 한 번 더
		if (score(one).score > base.score - 0.5)
			for (const st2 of steps) {
				const two = undo(one, st2);
				if (two !== null) add(two, [st2, st]);
			}
	}
	return [...seen.values()]
		.filter((c) => c.score.score > base.score + 0.3 && (c.score.hangul > 0 || c.score.score > 0.55))
		// 점수가 같으면 짧은 글 먼저: UTF-8 은 3바이트가 한 글자라 바르게 되돌린 글이 짧다 (Ã¬Â£Â¼… → 주문, CP949 로 읽으면 챙짙쩌…)
		.sort((a, b) => (Math.abs(b.score.score - a.score.score) > 1e-9 ? b.score.score - a.score.score : a.score.length - b.score.length || a.steps.length - b.steps.length))
		.slice(0, max);
}

/** 아스키가 아닌 글자 중 이웃도 아스키가 아닌 비율이 높은지 (깨진 라틴 문자 덩어리) */
function latinClustered(s: string): boolean {
	const cs = [...s];
	const high = (ch: string | undefined) => !!ch && ch.charCodeAt(0) >= 0x80 && ch.charCodeAt(0) < 0x2200 && !(ch.charCodeAt(0) >= 0xac00);
	let n = 0, adj = 0;
	cs.forEach((ch, i) => {
		if (!high(ch)) return;
		n++;
		if (high(cs[i - 1]) || high(cs[i + 1])) adj++;
	});
	return n > 0 && adj / n >= 0.6;
}

/** 입력 자체가 정상으로 보이는지 / 되돌릴 수 없는 깨짐(? · �)인지 */
export function diagnose(s: string): { kind: 'ok' | 'question' | 'replacement' | 'garbled'; detail?: string } {
	const sc = score(s);
	if (/\?{2,}/.test(s) && sc.hangul === 0 && sc.latin === 0 && sc.rare === 0 && !/[^\x00-\x7f]/.test(s.replace(/\?/g, '')))
		return { kind: 'question', detail: '한글이 "?" 로 바뀌었습니다. 글자를 표현할 수 없는 인코딩(ISO-8859-1·US-ASCII)으로 저장·전송하면서 정보가 사라진 것이라 되돌릴 수 없습니다.' };
	if (sc.replaced > 0) {
		const guess = sc.rare > sc.latin ? ' 깨진 한글 모양(뷁 같은 드문 글자 + �)으로 보아 UTF-8 로 쓴 글을 CP949(EUC-KR)로 읽은 것 같습니다.' : sc.latin > 0 ? ' 라틴 글자 + � 모양으로 보아 CP949(EUC-KR)로 쓴 글을 UTF-8 로 읽은 것 같습니다.' : '';
		return { kind: 'replacement', detail: '"�"(U+FFFD) 는 읽는 쪽이 해석하지 못한 바이트를 버린 자리라 이 글자만으로는 되돌릴 수 없습니다. 원본(파일·DB·응답)을 올바른 인코딩으로 다시 읽으세요.' + guess };
	}
	if (!/[^\x00-\x7f]/.test(s)) return { kind: 'ok' };
	// 악센트 글자가 하나씩 떨어져 있으면(café) 정상 라틴 문자. 드문 한글(똠·햏·뷁)은 정상 글에도 가끔 나온다: 흔한 한글의 1/3 이하면 정상
	// (UTF-8 을 CP949 로 읽어 깨진 글은 드문 한글이 흔한 한글보다 많다)
	if (sc.rare * 3 <= sc.hangul && !latinClustered(s)) return { kind: 'ok' };
	if (sc.score > 0.9 && sc.rare === 0 && sc.latin === 0) return { kind: 'ok' };
	return { kind: 'garbled' };
}

/** 원인 설명 */
export function explain(steps: Step[]): { title: string; causes: string[] } {
	const st = steps[steps.length - 1];
	const wrote = ENC_LABEL[st.wrote], read = ENC_LABEL[st.read];
	const title = steps.length === 2 ? `두 번 깨짐: ${steps.map((x) => `${ENC_LABEL[x.wrote]} → ${ENC_LABEL[x.read]}`).join(', 다시 ')}` : `${wrote} 로 쓴 글을 ${read} 로 읽음`;
	let causes: string[];
	if (st.wrote === 'utf-8' && (st.read === 'cp1252' || st.read === 'latin1'))
		causes = [
			'서버가 요청 본문·쿼리 문자열을 ISO-8859-1 로 읽음: Tomcat 7 이하 URIEncoding 기본값, request.getParameter() 전에 setCharacterEncoding("UTF-8") 안 함 (Spring Boot 는 server.servlet.encoding.force=true)',
			'HTTP 응답 Content-Type 에 charset 이 없어 브라우저·HttpClient 가 ISO-8859-1 로 해석 (RestTemplate·OkHttp 기본값 확인)',
			'MySQL: 연결 문자셋이 latin1 (characterEncoding·SET NAMES) 이거나 latin1 컬럼에 UTF-8 바이트를 넣음 → 두 번 깨진 모양이면 이것',
			'new String(bytes) 를 기본 인코딩으로, 또는 getBytes("ISO-8859-1") 로 잘못 변환'
		];
	else if (st.wrote === 'utf-8' && st.read === 'cp949')
		causes = [
			'윈도 cmd·PowerShell(코드 페이지 949)에서 UTF-8 로그·파일을 출력 (chcp 65001 로 바꾸거나 -Dfile.encoding=UTF-8 / Java 18+ 기본 UTF-8)',
			'엑셀에서 BOM 없는 UTF-8 CSV 를 열기 (CSV 앞에 BOM 을 붙이거나 데이터 > 텍스트에서 가져오기로 65001 선택)',
			'Java 17 이하 한국어 윈도에서 file.encoding=MS949 인 채로 UTF-8 파일을 FileReader·Scanner 로 읽기',
			'예전 메모장·이클립스 작업공간 인코딩이 MS949'
		];
	else if (st.wrote === 'cp949' && (st.read === 'cp1252' || st.read === 'latin1'))
		causes = ['EUC-KR(MS949) 로 된 오래된 시스템·파일을 ISO-8859-1 로 받아 저장 (옛 JSP pageEncoding, 레거시 연동)', 'DB 가 latin1 인데 EUC-KR 바이트를 그대로 넣고 뺌'];
	else causes = ['EUC-KR(MS949) 파일을 UTF-8 로 열어 깨짐: 에디터에서 인코딩을 EUC-KR 로 바꿔 다시 여세요', '레거시 연동 응답이 EUC-KR 인데 UTF-8 로 읽음: 응답의 charset 을 확인하세요', '"�" 로 바뀐 글자는 되돌릴 수 없어 일부만 살아납니다'];
	return { title, causes };
}

/** 정상 글이 각 잘못으로 어떻게 깨지는지 (미리보기) */
export function corrupt(s: string, step: Step): string | null {
	const b = encode(s, step.wrote);
	return b ? decode(b, step.read) : null;
}
