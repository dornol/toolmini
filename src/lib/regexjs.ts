// Java(java.util.regex)·Python(re) 정규식을 같은 뜻의 JS 정규식(v 플래그)으로 옮긴다. regexlit.ts 가 부른다 (의존성 없음).
// 문법이 같아 보여도 뜻이 다른 것들을 바꾼다 (tests/fixtures/regexlit 에서 Java 21·Python 3.13 엔진과 같은 자리를 찾는지 확인):
//  · \A \z \Z, $ (끝 줄바꿈 앞에서도 맞음), Python 의 ^·$ (MULTILINE 에서 \n 만 줄바꿈), Python 의 . (\r 도 맞음)
//  · Python 의 \w \d \s \b (유니코드), Java 의 \s (ASCII 6자), \h \v \R, \p{Alpha} 같은 POSIX 이름(ASCII), \p{IsHangul}
//  · Java 의 [a-z&&[^aeiou]] (교집합)·[a[b]] (합집합), Python 의 {,3}, 8진·\x{…}·\U…, (?P<n>…)·(?P=n)·(?#…)
// JS 에 없는 것(소유 수량자·원자 그룹·\G·\X·블록 이름)은 그대로 두고 notes 로 알린다.

export type Dialect = 'java' | 'python';
/** i m s 와, Java UNICODE_CASE(U)·UNICODE_CHARACTER_CLASS(c), Python ASCII(a) */
export type Converted = { pattern: string; flags: string; notes: string[] };

// Java 의 줄 끝 (UNIX_LINES 가 아닐 때): \r\n 은 하나로
const J_EOL = String.raw`(?:\r\n|[\n\r\u0085\u2028\u2029])`;
// Python str 의 \w: 글자(L)·숫자(N)·_ (결합 문자 M 은 아님), \d: Nd, \s: str.isspace()
const PY_W = String.raw`\p{L}\p{N}_`;
const PY_S = String.raw`\t-\r\x1c- \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;
const J_S = String.raw`\t-\r `;
const J_H = String.raw` \t\xa0\u1680\u180e\u2000-\u200a\u202f\u205f\u3000`;
const J_V = String.raw`\n-\r\x85\u2028\u2029`;
// Java POSIX 이름 (UNICODE_CHARACTER_CLASS 가 아니면 ASCII 만)
const POSIX: Record<string, string> = {
	Lower: 'a-z',
	Upper: 'A-Z',
	ASCII: String.raw`\x00-\x7f`,
	Alpha: 'a-zA-Z',
	Digit: '0-9',
	Alnum: 'a-zA-Z0-9',
	Punct: String.raw`!-\/:-@\[-\`\{-~`,
	Graph: String.raw`!-~`,
	Print: String.raw` -~`,
	Blank: String.raw` \t`,
	Cntrl: String.raw`\x00-\x1f\x7f`,
	XDigit: '0-9a-fA-F',
	Space: String.raw`\t-\r `
};
// 클래스 안에서 v 플래그가 escape 를 요구하거나 허용하는 글자: 모두 escape 하면 안전
const CLASS_PUNCT = new Set('()[]{}/-|&!#$%*+,.:;<=>?@^`~\\'.split(''));
// 클래스 밖에서 escape 해야 하는 글자
const SYNTAX = new Set('^$\\.*+?()[]{}|/'.split(''));

/** \p{L} 하나면 [ ] 없이, \P 로 */
const setOut = (body: string, neg: boolean) => (/^\\p\{[^}]+\}$/.test(body) ? (neg ? '\\P' + body.slice(2) : body) : neg ? `[^${body}]` : `[${body}]`);
const hex = (cp: number) => (cp <= 0xffff ? '\\u' + cp.toString(16).padStart(4, '0') : `\\u{${cp.toString(16)}}`);
const litOut = (ch: string) => (SYNTAX.has(ch) ? '\\' + ch : ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t' : ch);
const litIn = (ch: string) => (CLASS_PUNCT.has(ch) ? '\\' + ch : ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t' : ch);

export function toJs(src: string, dialect: Dialect, flagsIn: string): Converted {
	const notes = new Set<string>();
	const has = (f: string) => flagsIn.includes(f);
	const py = dialect === 'python';
	const uniPy = py && !has('a'); // Python str 패턴은 기본이 유니코드
	const uniJava = !py && has('c');
	if (uniJava) notes.add('UNICODE_CHARACTER_CLASS 의 \\w·\\b 는 JS 에 꼭 맞는 것이 없어 유니코드 글자·숫자로 옮겼습니다 (결합 문자 등은 다를 수 있음)');
	const W = uniPy || uniJava ? PY_W : 'a-zA-Z0-9_';
	const D = uniPy || uniJava ? String.raw`\p{Nd}` : '0-9';
	const S = uniPy ? PY_S : uniJava ? String.raw`\s` : J_S;
	const wordB = (neg: boolean) => {
		if (!uniPy && !uniJava) return neg ? '\\B' : '\\b';
		const w = `[${W}]`;
		return neg ? `(?:(?<=${w})(?=${w})|(?<!${w})(?!${w}))` : `(?:(?<=${w})(?!${w})|(?<!${w})(?=${w}))`;
	};
	let i = 0;
	// 맨 앞 \G (앞 매치가 끝난 자리에서만) 는 JS 의 y(sticky) 와 같다
	let sticky = false;
	if (!py && src.startsWith('\\G')) (sticky = true), (i = 2);

	/** \ 다음 글자 하나 이상을 읽어 클래스 안(inClass)·밖에서 쓸 JS 조각으로. kind: 'set' 은 [..] 안에 넣을 내용 */
	function escape(inClass: boolean): { kind: 'char'; cp: number } | { kind: 'set'; body: string; neg: boolean } | { kind: 'raw'; text: string } {
		const c = src[i + 1];
		i += 2;
		if (c === undefined) return { kind: 'raw', text: '\\\\' };
		switch (c) {
			case 'n': return { kind: 'char', cp: 10 };
			case 't': return { kind: 'char', cp: 9 };
			case 'r': return { kind: 'char', cp: 13 };
			case 'f': return { kind: 'char', cp: 12 };
			case 'a': return { kind: 'char', cp: 7 };
			case 'e': if (!py) return { kind: 'char', cp: 27 }; break;
			case 'w': case 'W': case 'd': case 'D':
				// ASCII 뜻이면 JS 와 같으므로 그대로
				if (!uniPy && !uniJava) return { kind: 'raw', text: '\\' + c };
				return { kind: 'set', body: c.toLowerCase() === 'w' ? W : D, neg: c === 'W' || c === 'D' };
			case 's': case 'S': return { kind: 'set', body: S, neg: c === 'S' };
			case 'h': case 'H': if (!py) return { kind: 'set', body: J_H, neg: c === 'H' }; break;
			case 'v': return py ? { kind: 'char', cp: 11 } : { kind: 'set', body: J_V, neg: false };
			case 'V': if (!py) return { kind: 'set', body: J_V, neg: true }; break;
			case 'b':
				if (inClass) return { kind: 'char', cp: 8 }; // [\b] 는 백스페이스
				return { kind: 'raw', text: wordB(false) };
			case 'B': if (!inClass) return { kind: 'raw', text: wordB(true) }; break;
			case 'A': if (!inClass) return { kind: 'raw', text: String.raw`(?<![\s\S])` }; break;
			case 'z': if (!inClass && !py) return { kind: 'raw', text: String.raw`(?![\s\S])` }; break;
			case 'Z': if (!inClass) return { kind: 'raw', text: py ? String.raw`(?![\s\S])` : String.raw`(?=${J_EOL}?(?![\s\S]))` }; break;
			case 'R': if (!inClass && !py) return { kind: 'raw', text: String.raw`(?:\r\n|[\n-\r\x85\u2028\u2029])` }; break;
			case 'G': if (!inClass && !py) return notes.add('패턴 맨 앞이 아닌 \\G(앞 매치 끝)는 JS 에 없어 뺐습니다'), { kind: 'raw', text: '' }; break;
			case 'X': notes.add('\\X(글자 묶음)는 JS 에 없습니다'); return { kind: 'raw', text: '\\X' };
			case 'c': if (!py && /[@-_a-z?]/i.test(src[i] ?? '')) return { kind: 'char', cp: src.charCodeAt(i++) ^ 64 }; break;
			case 'x': {
				if (!py && src[i] === '{') {
					const end = src.indexOf('}', i);
					const cp = parseInt(src.slice(i + 1, end), 16);
					i = end + 1;
					return { kind: 'char', cp };
				}
				const h = /^[0-9a-fA-F]{2}/.exec(src.slice(i));
				if (h) return (i += 2), { kind: 'char', cp: parseInt(h[0], 16) };
				break;
			}
			case 'u': {
				const h = /^[0-9a-fA-F]{4}/.exec(src.slice(i));
				if (h) return (i += 4), { kind: 'char', cp: parseInt(h[0], 16) };
				break;
			}
			case 'U': {
				const h = py && /^[0-9a-fA-F]{8}/.exec(src.slice(i));
				if (h) return (i += 8), { kind: 'char', cp: parseInt(h[0], 16) };
				break;
			}
			case 'N': if (py && src[i] === '{') notes.add('\\N{이름} 은 JS 에 없습니다'); break;
			case 'p': case 'P': {
				if (py) {
					notes.add('Python re 는 \\p{…} 를 모릅니다 (regex 모듈 문법)');
					break;
				}
				let name: string;
				if (src[i] === '{') {
					const end = src.indexOf('}', i);
					name = src.slice(i + 1, end);
					i = end + 1;
				} else name = src[i++] ?? '';
				const neg = c === 'P';
				const body = javaProperty(name);
				if (body === undefined) {
					notes.add(`\\p{${name}} 는 JS 에 없는 이름입니다`);
					return { kind: 'raw', text: `\\${c}{${name}}` };
				}
				return { kind: 'set', body, neg };
			}
			case 'k': {
				const m = /^<(\w+)>/.exec(src.slice(i));
				if (m && !inClass) return (i += m[0].length), { kind: 'raw', text: `\\k<${m[1]}>` };
				break;
			}
			case '0': {
				// 8진: Java \0n·\0nn·\0mnn (m ≤ 3), Python \0·\0n·\0nn
				const m = (py ? /^[0-7]{0,2}/ : /^(?:[0-3][0-7]{2}|[0-7]{1,2})/).exec(src.slice(i))!;
				i += m[0].length;
				return { kind: 'char', cp: m[0] ? parseInt(m[0], 8) : 0 };
			}
			default:
				if (/[1-9]/.test(c)) {
					// Python: 세 자리 8진은 글자, 아니면 그룹 번호. Java: 그룹 번호
					const oct = py && /^[0-7]{2}/.exec(src.slice(i));
					if (oct && /[0-7]/.test(c)) return (i += 2), { kind: 'char', cp: parseInt(c + oct[0], 8) };
					if (inClass) return { kind: 'char', cp: parseInt(c, 8) };
					const more = /^\d*/.exec(src.slice(i))![0];
					i += py ? Math.min(more.length, 1) : more.length;
					return { kind: 'raw', text: '\\' + c + (py ? more.slice(0, 1) : more) };
				}
				if (!/[a-zA-Z0-9]/.test(c)) return { kind: 'char', cp: c.codePointAt(0)! };
		}
		// 모르는 escape 는 그대로 (JS 가 오류로 알려 줌)
		return { kind: 'raw', text: '\\' + c };
	}

	function javaProperty(name: string): string | undefined {
		const n = name.replace(/^Is(?=[A-Z])/, '');
		if (POSIX[n] && !uniJava) return POSIX[n];
		if (/^In[A-Z]/.test(name)) return undefined; // 유니코드 블록: JS 에 없음
		if (/^(L|Lu|Ll|Lt|Lm|Lo|M|Mn|Mc|Me|N|Nd|Nl|No|P|Pc|Pd|Ps|Pe|Pi|Pf|Po|S|Sm|Sc|Sk|So|Z|Zs|Zl|Zp|C|Cc|Cf|Cs|Co|Cn|LC)$/.test(n)) return `\\p{${n}}`;
		const kv = /^(gc|general_category|sc|script|scx|script_extensions|blk|block)=(\w+)$/i.exec(name);
		if (kv) {
			const k = kv[1].toLowerCase();
			if (k === 'blk' || k === 'block') return undefined;
			return `\\p{${k.startsWith('g') ? 'gc' : k.startsWith('scx') || k.startsWith('script_') ? 'scx' : 'sc'}=${kv[2]}}`;
		}
		const BIN: Record<string, string> = { Alphabetic: 'Alphabetic', Letter: 'L', Lowercase: 'Lowercase', Uppercase: 'Uppercase', Titlecase: 'Lt', Punctuation: 'P', Control: 'Cc', White_Space: 'White_Space', WhiteSpace: 'White_Space', Digit: 'Nd', Hex_Digit: 'Hex_Digit', HexDigit: 'Hex_Digit', Ideographic: 'Ideographic', Emoji: 'Emoji', Assigned: 'Assigned', Noncharacter_Code_Point: 'Noncharacter_Code_Point', Join_Control: 'Join_Control', javaLowerCase: 'Lowercase', javaUpperCase: 'Uppercase', javaWhitespace: 'White_Space', javaDigit: 'Nd', javaLetter: 'L', javaLetterOrDigit: 'L}\\p{Nd' };
		if (BIN[n]) return `\\p{${BIN[n]}}`;
		// 문자 체계 이름: \p{IsHangul}·\p{IsLatin}
		if (/^Is[A-Z]/.test(name) || /^[A-Z][a-z]+(?:_[A-Z][a-z]+)*$/.test(name)) return `\\p{sc=${n}}`;
		return undefined;
	}

	/** [ 부터 짝 ] 까지 → v 플래그 클래스 */
	function charClass(): string {
		i++; // [
		let neg = false;
		if (src[i] === '^') (neg = true), i++;
		const parts: string[][] = [[]]; // && 로 나뉜 피연산자마다 항목들
		let first = true;
		const atom = (): { text: string; cp?: number } | undefined => {
			const c = src[i];
			if (c === '\\') {
				const e = escape(true);
				if (e.kind === 'char') return { text: litIn(String.fromCodePoint(e.cp)), cp: e.cp };
				if (e.kind === 'set') return { text: /^\\[pP]\{[^}]+\}$/.test(e.body) && !e.neg ? e.body : e.neg ? `[^${e.body}]` : `[${e.body}]` };
				return { text: e.text };
			}
			const ch = String.fromCodePoint(src.codePointAt(i)!);
			i += ch.length;
			return { text: litIn(ch), cp: ch.codePointAt(0) };
		};
		while (i < src.length) {
			const c = src[i];
			if (c === ']' && !first) break;
			first = false;
			if (!py && c === '&' && src[i + 1] === '&') {
				i += 2;
				parts.push([]);
				continue;
			}
			if (!py && c === '[') {
				parts.at(-1)!.push(charClass());
				continue;
			}
			const a = atom()!;
			// 범위 a-b
			if (src[i] === '-' && src[i + 1] !== ']' && src[i + 1] !== undefined && a.cp !== undefined && !(src[i + 1] === '[' && !py)) {
				i++;
				const b = atom()!;
				if (b.cp !== undefined) {
					parts.at(-1)!.push(`${a.text}-${b.text}`);
					continue;
				}
				parts.at(-1)!.push(a.text, '\\-', b.text);
				continue;
			}
			parts.at(-1)!.push(a.text);
		}
		i++; // ]
		const ops = parts.filter((p) => p.length);
		if (ops.length > 1) {
			// 교집합: 피연산자마다 [ ] 로 감싼다 (v 플래그 문법)
			const body = ops.map((p) => (p.length === 1 && p[0].startsWith('[') ? p[0] : `[${p.join('')}]`)).join('&&');
			return neg ? `[^${body}]` : `[${body}]`;
		}
		return `[${neg ? '^' : ''}${(ops[0] ?? []).join('')}]`;
	}

	let out = '';
	// 그룹 안에서 나온 (?i) 같은 인라인 플래그는 그 그룹 끝까지 (?i: … ) 로
	const closeAt: number[] = [0];
	let depth = 0;
	while (i < src.length) {
		const c = src[i];
		if (c === '\\') {
			const e = escape(false);
			out += e.kind === 'char' ? (e.cp < 0x20 || e.cp === 0x7f || e.cp === 0x85 || e.cp === 0x2028 || e.cp === 0x2029 ? hex(e.cp) : litOut(String.fromCodePoint(e.cp))) : e.kind === 'set' ? setOut(e.body, e.neg) : e.text;
			continue;
		}
		if (c === '[') {
			out += charClass();
			continue;
		}
		if (c === '(') {
			const rest = src.slice(i);
			let m: RegExpExecArray | null;
			if ((m = /^\(\?P<(\w+)>/.exec(rest))) {
				out += `(?<${m[1]}>`;
				i += m[0].length;
				depth++;
				closeAt.push(0);
				continue;
			}
			if ((m = /^\(\?P=(\w+)\)/.exec(rest))) {
				out += `\\k<${m[1]}>`;
				i += m[0].length;
				continue;
			}
			if ((m = /^\(\?#[^)]*\)/.exec(rest))) {
				i += m[0].length;
				continue;
			}
			if ((m = /^\(\?([imsxuUadL]*)(?:-([imsx]*))?\)/.exec(rest)) && (m[1] || m[2])) {
				// 가운데 인라인 플래그: 지금 그룹 끝까지 적용
				const on = [...m[1]].filter((f) => 'ims'.includes(f)).join('');
				const off = [...(m[2] ?? '')].filter((f) => 'ims'.includes(f)).join('');
				if (/[xuUadL]/.test(m[1])) notes.add(`인라인 플래그 (?${m[1]}) 중 i·m·s 밖의 것은 옮기지 않았습니다`);
				i += m[0].length;
				if (on || off) {
					out += `(?${on}${off ? '-' + off : ''}:`;
					closeAt[closeAt.length - 1]++;
					notes.add('패턴 가운데의 (?i) 같은 인라인 플래그는 (?i:…) 로 옮겼습니다 (Chrome 125·Firefox 132·Safari 18.4 이상)');
				}
				continue;
			}
			if (/^\(\?>/.test(rest)) notes.add('원자 그룹 (?>…) 은 JS 에 없습니다');
			if (/^\(\?[imsx-]+:/.test(rest)) notes.add('(?i:…) 같은 플래그 그룹은 Chrome 125·Firefox 132·Safari 18.4 이상에서만 됩니다');
			out += c;
			i++;
			depth++;
			closeAt.push(0);
			continue;
		}
		if (c === ')') {
			out += ')'.repeat(closeAt.pop() ?? 0) + ')';
			if (!closeAt.length) closeAt.push(0);
			depth--;
			i++;
			continue;
		}
		if (c === '{') {
			const m = /^\{(\d*)(,?)(\d*)\}/.exec(src.slice(i));
			if (m && (m[1] || (py && m[2] && m[3]))) {
				out += `{${m[1] || '0'}${m[2]}${m[3]}}`;
				i += m[0].length;
				if (src[i] === '+') possessive();
				continue;
			}
			out += '\\{';
			i++;
			continue;
		}
		if (c === '}' || c === ']') {
			out += '\\' + c;
			i++;
			continue;
		}
		if (c === '$') {
			// Java·Python 의 $ 는 맨 끝 줄바꿈 앞에서도 맞는다. Python MULTILINE 은 \n 앞만
			if (py) out += has('m') ? String.raw`(?![^\n])` : String.raw`(?=\n?(?![\s\S]))`;
			else out += has('m') ? '$' : String.raw`(?=${J_EOL}?(?![\s\S]))`;
			i++;
			continue;
		}
		if (c === '^') {
			out += py && has('m') ? String.raw`(?<![^\n])` : '^';
			i++;
			continue;
		}
		if (c === '.' && py && !has('s')) {
			// Python 의 . 은 \n 만 빼고 (\r·\u2028 도 맞음)
			out += String.raw`[^\n]`;
			i++;
			continue;
		}
		if ((c === '*' || c === '+' || c === '?') && src[i + 1] === '+') {
			out += c;
			i++;
			possessive();
			continue;
		}
		if (c === '/') {
			out += '\\/';
			i++;
			continue;
		}
		const ch = String.fromCodePoint(src.codePointAt(i)!);
		out += ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch;
		i += ch.length;
	}
	out += ')'.repeat(closeAt[0] ?? 0);

	function possessive() {
		notes.add('소유 수량자(*+ ++ ?+)는 JS 에 없어 보통 수량자로 옮겼습니다 (되돌아가기를 하므로 결과가 다를 수 있음)');
		i++;
	}

	if (!py && has('i') && !has('U') && /[^\x00-\x7f]|\\p/.test(src)) notes.add('Java CASE_INSENSITIVE 는 UNICODE_CASE 가 없으면 ASCII 만 대소문자를 무시하지만, JS 는 é·É 같은 글자도 같게 봅니다');
	// 뒤 참조한 그룹이 아직 안 잡혔으면 (a)|\1·(a)?\1 Java·Python 은 실패, JS 는 빈 글로 통과
	if (/\\[1-9]|\\k<|\(\?P=/.test(src) && /\||[?*]|\{0/.test(src.replace(/\\./g, ''))) notes.add('뒤 참조(\\1·\\k<이름>)한 그룹이 아직 잡히지 않았으면 Java·Python 은 실패하지만 JS 는 빈 글로 통과합니다');
	if (sticky) notes.add('맨 앞 \\G 는 y(sticky) 플래그로 옮겼습니다');
	// Python 은 ^·$ 를 직접 옮겼으므로 m 은 필요 없다
	const flags = 'g' + (has('i') ? 'i' : '') + (has('m') && !py ? 'm' : '') + (has('s') ? 's' : '') + 'v' + (sticky ? 'y' : '');
	return { pattern: out, flags, notes: [...notes] };
}
