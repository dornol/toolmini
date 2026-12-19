// 붙여 넣은 정규식 리터럴 한 줄 → 패턴·플래그. 홈 화면 감지(detect.ts)와 정규식 테스터가 같이 쓴다 (의존성 없음).
// JS /…/flags, Java Pattern.compile("…"[, flags]), Python re.xxx(r"…"[, flags]) 를 읽는다.

export type RegexLiteral = { pattern: string; flags: string; from: 'js' | 'java' | 'python' };

/** 정규식에만 흔한 글자 (경로·나눗셈과 구별) */
const META = /\\[dDwWsSbB]|[[\]()^$|+*?{}]/;

const JAVA_FLAGS: Record<string, string> = { CASE_INSENSITIVE: 'i', MULTILINE: 'm', DOTALL: 's' };
const PY_FLAGS: Record<string, string> = { I: 'i', IGNORECASE: 'i', M: 'm', MULTILINE: 'm', S: 's', DOTALL: 's' };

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
	if (java) return { pattern: java[1].replace(/\\(["\\])/g, '$1'), flags: mapFlags(java[2], JAVA_FLAGS), from: 'java' };
	// Python raw string 만 (일반 문자열은 escape 규칙이 달라 그대로 옮기면 틀린다)
	const py = /\bre\.(?:compile|search|match|fullmatch|findall|finditer|sub|subn|split)\(\s*[rR](["'])((?:\\.|(?!\1)[^\\])*)\1\s*(?:,\s*(.*))?\)\s*$/.exec(s);
	if (py) {
		// sub(pattern, repl, string, flags=…) 처럼 뒤 인자에 섞인 플래그만 본다
		const flagArg = py[3]?.match(/\bre\.\w+(\s*\|\s*re\.\w+)*/g)?.join('|');
		return { pattern: py[2], flags: mapFlags(flagArg?.replace(/re\./g, ''), PY_FLAGS), from: 'python' };
	}
	return;
}
