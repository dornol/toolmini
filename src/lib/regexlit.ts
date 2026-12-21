// 붙여 넣은 정규식 리터럴 한 줄 → 패턴·플래그. 홈 화면 감지(detect.ts)와 정규식 테스터가 같이 쓴다 (의존성 없음).
// JS /…/flags, Java Pattern.compile("…"[, flags]), Python re.xxx(r"…"[, flags]) 를 읽는다. Java·Python 은 regexjs.ts 로 같은 뜻의 JS 로 옮긴다.
import { toJs } from './regexjs';

export type RegexLiteral = {
	pattern: string;
	flags: string;
	from: 'js' | 'java' | 'python';
	/** 옮기면서 바꾼 것·주의 (COMMENTS 모드 풀기, 플래그 자리가 아닌 곳의 re.I 등) */
	notes?: string[];
};

/** 정규식에만 흔한 글자 (경로·나눗셈과 구별) */
const META = /\\[dDwWsSbB]|[[\]()^$|+*?{}]/;

// x: 공백·# 주석 무시 (JS 에는 없어 패턴에서 지운다)
// U: UNICODE_CASE, c: UNICODE_CHARACTER_CLASS, a: Python ASCII (regexjs.ts 가 읽고 JS 플래그에서는 뺀다)
const JAVA_FLAGS: Record<string, string> = { CASE_INSENSITIVE: 'i', MULTILINE: 'm', DOTALL: 's', COMMENTS: 'x', UNICODE_CASE: 'U', UNICODE_CHARACTER_CLASS: 'c' };
const PY_FLAGS: Record<string, string> = { I: 'i', IGNORECASE: 'i', M: 'm', MULTILINE: 'm', S: 's', DOTALL: 's', X: 'x', VERBOSE: 'x', A: 'a', ASCII: 'a' };

/** Java 문자열 리터럴 escape 풀기 (\t \n \b \r \f \s \' \" \\ 8진 \uXXXX) — 컴파일러가 하는 그대로 */
function javaString(body: string): string {
	return body.replace(/\\u+([0-9a-fA-F]{4})|\\([0-3][0-7]{0,2}|[4-7][0-7]?)|\\(.)/g, (_, u, oct, c) => {
		if (u) return String.fromCharCode(parseInt(u, 16));
		if (oct) return String.fromCharCode(parseInt(oct, 8));
		return ({ t: '\t', n: '\n', b: '\b', r: '\r', f: '\f', s: ' ' } as Record<string, string>)[c] ?? c;
	});
}

/**
 * COMMENTS(Java)·VERBOSE(Python) 모드의 패턴을 보통 패턴으로: escape 안 된 공백과 # 부터 줄 끝까지를 지운다.
 * Java 는 [] 안의 공백도 무시하고, Python 은 [] 안은 그대로 둔다
 */
function stripExtended(p: string, inClass: boolean): string {
	let out = '';
	let cls = false;
	for (let i = 0; i < p.length; i++) {
		const c = p[i];
		if (c === '\\') {
			// escape 한 공백·# 은 글자 그대로 (JS u 플래그에선 \  같은 escape 가 오류라 escape 를 뗀다)
			out += /[\s#]/.test(p[i + 1] ?? '') ? p[i + 1] : c + (p[i + 1] ?? '');
			i++;
			continue;
		}
		if (cls) {
			if (c === ']') cls = false;
			if (!inClass || !/\s/.test(c)) out += c;
			continue;
		}
		if (c === '[') cls = true;
		else if (/\s/.test(c)) continue;
		else if (c === '#') {
			while (i < p.length && p[i] !== '\n') i++;
			continue;
		}
		out += c;
	}
	return out;
}

/** 맨 바깥 쉼표로 인자를 나눈다 (괄호·따옴표 안의 쉼표는 그대로) */
function splitArgs(s: string): string[] {
	const out: string[] = [];
	let depth = 0,
		q = '',
		cur = '';
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (q) {
			cur += c;
			if (c === '\\') cur += s[++i] ?? '';
			else if (c === q) q = '';
			continue;
		}
		if (c === '"' || c === "'") q = c;
		else if ('([{'.includes(c)) depth++;
		else if (')]}'.includes(c)) depth--;
		else if (c === ',' && depth === 0) {
			out.push(cur.trim());
			cur = '';
			continue;
		}
		cur += c;
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
}

/** re 함수에서 패턴 다음 몇째 자리 인자가 flags 인지 (sub 의 넷째는 count, split 의 셋째는 maxsplit) */
const PY_FLAG_POS: Record<string, number> = { compile: 0, search: 1, match: 1, fullmatch: 1, findall: 1, finditer: 1, split: 2, sub: 3, subn: 3 };

/** Java 의 \Q…\E (글자 그대로) 를 escape 한 글자로 (JS 에 없는 문법) */
function unquote(p: string): string {
	let out = '';
	for (let i = 0; i < p.length; i++) {
		if (p[i] !== '\\') {
			out += p[i];
			continue;
		}
		if (p[i + 1] !== 'Q') {
			out += p[i] + (p[i + 1] ?? '');
			i++;
			continue;
		}
		const end = p.indexOf('\\E', i + 2);
		const lit = p.slice(i + 2, end < 0 ? p.length : end);
		out += lit.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
		i = end < 0 ? p.length : end + 1;
	}
	return out;
}

/** 맨 앞 인라인 플래그 (?i)·(?ms) 는 플래그로 옮기고(JS 에 없는 문법), x 플래그는 패턴에 녹이고 flags 에서 뺀다 */
function finish(r: RegexLiteral, inClass: boolean): RegexLiteral {
	// 맨 앞 인라인 플래그: Java (?u)=UNICODE_CASE·(?U)=UNICODE_CHARACTER_CLASS, Python (?a)=ASCII
	const inline = /^\(\?([imsxuUadL]+)\)/.exec(r.pattern);
	if (inline) {
		const map: Record<string, string> = r.from === 'java' ? { u: 'U', U: 'c' } : { u: '' };
		const add = [...new Set(inline[1])].map((f) => map[f] ?? f).filter((f) => f && 'imsxUca'.includes(f) && !r.flags.includes(f)).join('');
		r = { ...r, pattern: r.pattern.slice(inline[0].length), flags: r.flags + add };
	}
	if (r.flags.includes('x')) r = { ...r, pattern: stripExtended(r.pattern, inClass), flags: r.flags.replace('x', ''), notes: [...(r.notes ?? []), '공백·# 주석 무시 모드(COMMENTS·VERBOSE)라 공백과 주석을 지운 패턴으로 옮겼습니다'] };
	// 문법이 같아 보여도 뜻이 다른 것(\A·$·Python \w 등)을 JS(v 플래그) 로
	const js = toJs(r.pattern, r.from === 'java' ? 'java' : 'python', r.flags);
	const notes = [...(r.notes ?? []), ...js.notes];
	return { ...r, pattern: js.pattern, flags: js.flags, ...(notes.length ? { notes } : {}) };
}

function mapFlags(src: string | undefined, table: Record<string, string>): string {
	let f = 'g';
	for (const name of src?.match(/\w+/g) ?? []) {
		const c = table[name];
		if (c && !f.includes(c)) f += c;
	}
	return f;
}

export function parseRegexLiteral(input: string): RegexLiteral | undefined {
	const s = input.trim();
	if (!s || s.includes('\n')) return;
	// JS: 본문에 escape 안 된 / 가 없어야 한다 (경로 /usr/local/bin/ 은 빠짐)
	const js = /^\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+)\/([dgimsuvy]*)$/.exec(s);
	if (js) {
		if (!META.test(js[1])) return;
		return { pattern: js[1], flags: js[2], from: 'js' };
	}
	// Java: 문자열 escape 를 한 겹 푼다 ("\\d" → \d, \" → ")
	const java = /\bPattern\.compile\(\s*"((?:\\.|[^"\\])*)"\s*(?:,\s*([^)]*))?\)/.exec(s);
	if (java) return finish({ pattern: unquote(javaString(java[1])), flags: mapFlags(java[2], JAVA_FLAGS), from: 'java' }, true);
	// Python raw string 만 (일반 문자열은 escape 규칙이 달라 그대로 옮기면 틀린다)
	const py = /\bre\.(compile|search|match|fullmatch|findall|finditer|sub|subn|split)\(\s*[rR](["'])((?:\\.|(?!\2)[^\\])*)\2\s*(?:,\s*(.*))?\)\s*$/.exec(s);
	if (py) {
		// flags= 이름 인자, 아니면 그 함수의 flags 자리 인자만 플래그다 (re.sub(p, r, s, re.I) 의 re.I 는 count 로 들어가 대소문자 무시가 안 됨)
		const args = splitArgs(py[4] ?? '');
		const named = args.find((a) => /^flags\s*=/.test(a));
		const positional = args.filter((a) => !/^\w+\s*=/.test(a));
		const flagArg = named ? named.replace(/^flags\s*=/, '') : positional[PY_FLAG_POS[py[1]]];
		const notes = positional.filter((a, i) => i !== PY_FLAG_POS[py[1]] && /\bre\.[A-Z]/.test(a)).map((a) => `${a} 는 re.${py[1]}() 의 플래그 자리가 아니라서(count·maxsplit 등) Python 에서도 플래그로 쓰이지 않습니다 — flags=${a} 로 넘기세요`);
		// 이름 붙은 그룹 (?P<n>…)·(?P=n) 은 JS 문법 (?<n>…)·\k<n> 으로
		const pattern = py[3];
		const r: RegexLiteral = { pattern, flags: mapFlags(flagArg?.replace(/re\./g, ''), PY_FLAGS), from: 'python' };
		return finish(notes.length ? { ...r, notes } : r, false);
	}
	return;
}
