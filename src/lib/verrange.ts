// 버전 비교·범위 (/version): npm(node-semver 7 의 범위 규칙), Maven(maven-artifact ComparableVersion·VersionRange), Gradle(버전 순서·동적 버전·범위).
// 세 엔진의 실제 결과와 맞춘다 (tests/fixtures/verrange: node-semver·maven-artifact·Gradle 내부 VersionParser).

export type Scheme = 'npm' | 'maven' | 'gradle';

// ════════ npm (SemVer 2.0 + node-semver 범위) ════════

export type SemVer = { major: number; minor: number; patch: number; pre: (string | number)[]; build: string[]; version: string };
const NUM = '0|[1-9]\\d*';
const NONNUM = '\\d*[a-zA-Z-][a-zA-Z0-9-]*';
const PREID = `(?:${NONNUM}|${NUM})`;
const PRE = `(?:-(${PREID}(?:\\.${PREID})*))`;
const BUILDID = '[a-zA-Z0-9-]+';
const BUILD = `(?:\\+(${BUILDID}(?:\\.${BUILDID})*))`;
const FULLPLAIN = `v?(${NUM})\\.(${NUM})\\.(${NUM})${PRE}?${BUILD}?`;
const GTLT = '((?:<|>)?=?)';
const XID = `${NUM}|x|X|\\*`;
const XRANGEPLAIN = `[v=\\s]*(${XID})(?:\\.(${XID})(?:\\.(${XID})(?:${PRE})?${BUILD}?)?)?`;
const RE = {
	full: new RegExp(`^${FULLPLAIN}$`),
	comparator: new RegExp(`^${GTLT}\\s*(${FULLPLAIN})$|^$`),
	hyphen: new RegExp(`^\\s*(${XRANGEPLAIN})\\s+-\\s+(${XRANGEPLAIN})\\s*$`),
	comparatorTrim: new RegExp(`(\\s*)${GTLT}\\s*(${FULLPLAIN}|${XRANGEPLAIN})`, 'g'),
	tildeTrim: /(\s*)(?:~>?)\s+/g,
	caretTrim: /(\s*)(?:\^)\s+/g,
	tilde: new RegExp(`^(?:~>?)${XRANGEPLAIN}$`),
	caret: new RegExp(`^(?:\\^)${XRANGEPLAIN}$`),
	xrange: new RegExp(`^${GTLT}\\s*${XRANGEPLAIN}$`),
	star: /(<|>)?=?\s*\*/,
	gte0: /^\s*>=\s*0\.0\.0\s*$/,
	build: new RegExp(BUILD)
};

export function parseSemver(v: string): SemVer | null {
	const s = v.trim();
	if (s.length > 256) return null;
	const m = RE.full.exec(s);
	if (!m) return null;
	const [major, minor, patch] = [+m[1], +m[2], +m[3]];
	if ([major, minor, patch].some((n) => n > Number.MAX_SAFE_INTEGER)) return null;
	const pre = m[4] ? m[4].split('.').map((id) => (/^\d+$/.test(id) && +id <= Number.MAX_SAFE_INTEGER ? +id : id)) : [];
	return { major, minor, patch, pre, build: m[5] ? m[5].split('.') : [], version: `${major}.${minor}.${patch}${pre.length ? '-' + pre.join('.') : ''}` };
}
const cmpId = (a: string | number, b: string | number) => {
	const an = typeof a === 'number', bn = typeof b === 'number';
	if (an && bn) return a === b ? 0 : a < b ? -1 : 1;
	if (an) return -1;
	if (bn) return 1;
	return a === b ? 0 : a < b ? -1 : 1;
};
export function compareSemver(a: SemVer, b: SemVer): number {
	for (const k of ['major', 'minor', 'patch'] as const) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
	if (a.pre.length && !b.pre.length) return -1;
	if (!a.pre.length && b.pre.length) return 1;
	for (let i = 0; ; i++) {
		const x = a.pre[i], y = b.pre[i];
		if (x === undefined && y === undefined) return 0;
		if (y === undefined) return 1;
		if (x === undefined) return -1;
		const c = cmpId(x, y);
		if (c) return c;
	}
}

type Comparator = { op: '' | '<' | '<=' | '>' | '>='; v: SemVer | null; value: string };
const isX = (id: string | undefined) => !id || id.toLowerCase() === 'x' || id === '*';

function hyphenReplace(_: string, from: string, fM: string, fm: string, fp: string, fpr: string, _fb: string, to: string, tM: string, tm: string, tp: string, tpr: string) {
	if (isX(fM)) from = '';
	else if (isX(fm)) from = `>=${fM}.0.0`;
	else if (isX(fp)) from = `>=${fM}.${fm}.0`;
	else from = `>=${from}`;
	if (isX(tM)) to = '';
	else if (isX(tm)) to = `<${+tM + 1}.0.0-0`;
	else if (isX(tp)) to = `<${tM}.${+tm + 1}.0-0`;
	else if (tpr) to = `<=${tM}.${tm}.${tp}-${tpr}`;
	else to = `<=${to}`;
	return `${from} ${to}`.trim();
}
function replaceTilde(comp: string) {
	return comp.replace(RE.tilde, (_, M, m, p, pr) => {
		if (isX(M)) return '';
		if (isX(m)) return `>=${M}.0.0 <${+M + 1}.0.0-0`;
		if (isX(p)) return `>=${M}.${m}.0 <${M}.${+m + 1}.0-0`;
		if (pr) return `>=${M}.${m}.${p}-${pr} <${M}.${+m + 1}.0-0`;
		return `>=${M}.${m}.${p} <${M}.${+m + 1}.0-0`;
	});
}
function replaceCaret(comp: string) {
	return comp.replace(RE.caret, (_, M, m, p, pr) => {
		if (isX(M)) return '';
		if (isX(m)) return `>=${M}.0.0 <${+M + 1}.0.0-0`;
		if (isX(p)) return M === '0' ? `>=${M}.${m}.0 <${M}.${+m + 1}.0-0` : `>=${M}.${m}.0 <${+M + 1}.0.0-0`;
		const lo = `>=${M}.${m}.${p}${pr ? '-' + pr : ''}`;
		if (M === '0') return m === '0' ? `${lo} <${M}.${m}.${+p + 1}-0` : `${lo} <${M}.${+m + 1}.0-0`;
		return `${lo} <${+M + 1}.0.0-0`;
	});
}
function replaceXRange(comp: string) {
	return comp.replace(RE.xrange, (ret, gtlt: string, M: string, m: string, p: string) => {
		const xM = isX(M), xm = xM || isX(m), xp = xm || isX(p), anyX = xp;
		if (gtlt === '=' && anyX) gtlt = '';
		let pr = '';
		if (xM) return gtlt === '>' || gtlt === '<' ? '<0.0.0-0' : '*';
		if (gtlt && anyX) {
			let Mn = +M, mn = xm ? 0 : +m, pn = 0;
			if (gtlt === '>') {
				gtlt = '>=';
				if (xm) (Mn += 1), (mn = 0), (pn = 0);
				else (mn += 1), (pn = 0);
			} else if (gtlt === '<=') {
				gtlt = '<';
				if (xm) Mn += 1;
				else mn += 1;
			}
			if (gtlt === '<') pr = '-0';
			return `${gtlt}${Mn}.${mn}.${pn}${pr}`;
		}
		if (xm) return `>=${M}.0.0 <${+M + 1}.0.0-0`;
		if (xp) return `>=${M}.${m}.0 <${M}.${+m + 1}.0-0`;
		return ret;
	});
}
const each = (comp: string, f: (c: string) => string) => comp.trim().split(/\s+/).map(f).join(' ');

function parseComparator(c: string): Comparator {
	const m = RE.comparator.exec(c);
	if (!m) throw new Error(`범위에 알 수 없는 조각 "${c}"`);
	const op = (m[1] === '=' ? '' : m[1]) as Comparator['op'];
	if (!m[2]) return { op: '', v: null, value: '' };
	const v = parseSemver(m[2])!;
	return { op, v, value: op + v.version };
}
const isNullSet = (c: Comparator) => c.value === '<0.0.0-0';

function parseSet(range: string): Comparator[] {
	let r = range.replace(RE.hyphen, hyphenReplace as never);
	r = r.replace(RE.comparatorTrim, '$1$2$3').replace(RE.tildeTrim, '$1~').replace(RE.caretTrim, '$1^');
	const list = r
		.split(' ')
		.map((comp) => {
			let c = comp.replace(RE.build, '');
			c = each(c, replaceCaret);
			c = each(c, replaceTilde);
			c = each(c, replaceXRange);
			c = c.trim().replace(RE.star, '');
			return c;
		})
		.join(' ')
		.split(/\s+/)
		.map((c) => c.trim().replace(RE.gte0, ''));
	const map = new Map<string, Comparator>();
	for (const s of list) {
		const c = parseComparator(s);
		if (isNullSet(c)) return [c];
		map.set(c.value, c);
	}
	if (map.size > 1 && map.has('')) map.delete('');
	return [...map.values()];
}

export type NpmRange = { sets: Comparator[][]; text: string };
export function parseNpmRange(range: string): NpmRange {
	const raw = range.trim().replace(/\s+/g, ' ');
	let sets = raw
		.split('||')
		.map((r) => parseSet(r.trim()))
		.filter((c) => c.length);
	if (!sets.length) throw new Error('npm 범위가 아닙니다');
	if (sets.length > 1) {
		const first = sets[0];
		sets = sets.filter((c) => !isNullSet(c[0]));
		if (!sets.length) sets = [first];
		else if (sets.length > 1) {
			const any = sets.find((c) => c.length === 1 && c[0].value === '');
			if (any) sets = [any];
		}
	}
	const text = sets.map((s) => s.map((c) => c.value).join(' ').trim()).join('||').trim() || '*';
	return { sets, text };
}
function testComparator(c: Comparator, v: SemVer) {
	if (!c.v) return true;
	const r = compareSemver(v, c.v);
	switch (c.op) {
		case '':
			return r === 0;
		case '<':
			return r < 0;
		case '<=':
			return r <= 0;
		case '>':
			return r > 0;
		case '>=':
			return r >= 0;
	}
}
export function npmSatisfies(v: SemVer, range: NpmRange, includePrerelease = false): boolean {
	return range.sets.some((set) => {
		if (!set.every((c) => testComparator(c, v))) return false;
		if (v.pre.length && !includePrerelease)
			return set.some((c) => c.v && c.v.pre.length && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch);
		return true;
	});
}

// ════════ Maven (ComparableVersion) ════════

type MItem = { t: 'int'; v: bigint } | { t: 'str'; v: string } | { t: 'list'; v: MItem[] };

const QUALIFIERS = ['alpha', 'beta', 'milestone', 'rc', 'snapshot', '', 'sp'];
const RELEASE_Q = ['ga', 'final', 'release'];
const ALIASES: Record<string, string> = { ga: '', final: '', release: '', cr: 'rc' };
const RELEASE_INDEX = String(QUALIFIERS.indexOf(''));
function comparableQualifier(q: string): string {
	if (RELEASE_Q.includes(q)) return RELEASE_INDEX;
	const i = QUALIFIERS.indexOf(q);
	return i === -1 ? `${QUALIFIERS.length}-${q}` : String(i);
}
const strCmp = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
function strItem(v: string, followedByDigit: boolean): { t: 'str'; v: string } {
	if (followedByDigit && v.length === 1) v = v === 'a' ? 'alpha' : v === 'b' ? 'beta' : v === 'm' ? 'milestone' : v;
	return { t: 'str', v: ALIASES[v] ?? v };
}
const mIsNull = (i: MItem): boolean => (i.t === 'int' ? i.v === 0n : i.t === 'str' ? comparableQualifier(i.v) === RELEASE_INDEX : i.t === 'list' ? i.v.length === 0 : false);
const javaCmp = (a: string, b: string) => {
	// Java String.compareTo (UTF-16 단위, 길이가 다르면 길이 차)
	const n = Math.min(a.length, b.length);
	for (let i = 0; i < n; i++) if (a.charCodeAt(i) !== b.charCodeAt(i)) return a.charCodeAt(i) - b.charCodeAt(i);
	return a.length - b.length;
};
const sign = (n: number) => (n < 0 ? -1 : n > 0 ? 1 : 0);

function mCmp(a: MItem, b: MItem | null): number {
	switch (a.t) {
		case 'int':
			if (!b) return a.v === 0n ? 0 : 1;
			if (b.t === 'int') return a.v === b.v ? 0 : a.v < b.v ? -1 : 1;
			return 1;
		case 'str':
			if (!b) return sign(javaCmp(comparableQualifier(a.v), RELEASE_INDEX));
			if (b.t === 'str') return sign(javaCmp(comparableQualifier(a.v), comparableQualifier(b.v)));
			return -1;
		case 'list': {
			if (!b) {
				// MNG-6964: 목록 전체를 null 과 비교
				for (const i of a.v) {
					const r = mCmp(i, null);
					if (r) return r;
				}
				return 0;
			}
			if (b.t === 'int') return -1;
			if (b.t === 'str') return 1;
			const n = Math.max(a.v.length, b.v.length);
			for (let i = 0; i < n; i++) {
				const l = a.v[i] ?? null, r = b.v[i] ?? null;
				const res = l === null ? (r === null ? 0 : -1 * mCmp(r, l)) : mCmp(l, r);
				if (res) return res;
			}
			return 0;
		}
	}
}
function parseItem(digit: boolean, buf: string): MItem {
	if (digit) return { t: 'int', v: BigInt(buf.replace(/^0+(?=.)/, '') || '0') };
	return strItem(buf, false);
}
/** 끝의 null(0, "", 빈 목록)을 지운다. 목록이 아닌 값을 만나면 멈춤 */
function normalize(list: MItem[]) {
	for (let i = list.length - 1; i >= 0; i--) {
		if (mIsNull(list[i])) list.splice(i, 1);
		else if (list[i].t !== 'list') break;
	}
}
/** maven-artifact 3.9 ComparableVersion.parseVersion */
export function parseMaven(version: string): MItem[] {
	const v = version.toLowerCase();
	const root: MItem[] = [];
	let list = root;
	const stack: MItem[][] = [root];
	let isDigit = false, start = 0;
	const push = () => {
		const n: MItem[] = [];
		list.push({ t: 'list', v: n });
		list = n;
		stack.push(n);
	};
	for (let i = 0; i < v.length; i++) {
		const c = v[i];
		if (c === '.') {
			list.push(i === start ? { t: 'int', v: 0n } : parseItem(isDigit, v.slice(start, i)));
			start = i + 1;
		} else if (c === '-') {
			list.push(i === start ? { t: 'int', v: 0n } : parseItem(isDigit, v.slice(start, i)));
			start = i + 1;
			push();
		} else if (c >= '0' && c <= '9') {
			if (!isDigit && i > start) {
				// 1.0.0.X1 < 1.0.0-X2: .X 를 -X 처럼
				if (list.length) push();
				list.push(strItem(v.slice(start, i), true));
				start = i;
				push();
			}
			isDigit = true;
		} else {
			if (isDigit && i > start) {
				list.push(parseItem(true, v.slice(start, i)));
				start = i;
				push();
			}
			isDigit = false;
		}
	}
	if (v.length > start) {
		if (!isDigit && list.length) push();
		list.push(parseItem(isDigit, v.slice(start)));
	}
	while (stack.length) normalize(stack.pop()!);
	return root;
}
export function compareMaven(a: string, b: string): number {
	return mCmp({ t: 'list', v: parseMaven(a) }, { t: 'list', v: parseMaven(b) });
}
/** ComparableVersion.getCanonical() */
export function mavenCanonical(v: string): string {
	const out = (items: MItem[]): string => {
		let s = '';
		items.forEach((it, i) => {
			if (i > 0) s += it.t === 'list' ? '-' : '.';
			s += it.t === 'int' ? String(it.v) : it.t === 'str' ? it.v : out(it.v);
		});
		return s;
	};
	return out(parseMaven(v));
}

// ── Maven VersionRange ──
export type Restriction = { lower?: string; lowerInc: boolean; upper?: string; upperInc: boolean };
export type MavenRange = { restrictions: Restriction[]; recommended?: string };

/** maven-artifact VersionRange.createFromVersionSpec */
export function parseMavenRange(spec: string): MavenRange {
	let process = spec.trim();
	const restrictions: Restriction[] = [];
	let upperBound: string | undefined;
	while (process.startsWith('[') || process.startsWith('(')) {
		const i1 = process.indexOf(')'), i2 = process.indexOf(']');
		let index = i2;
		if ((i2 < 0 || i1 < i2) && i1 >= 0) index = i1;
		if (index < 0) throw new Error(`범위가 닫히지 않았습니다: ${spec}`);
		const r = parseRestriction(process.slice(0, index + 1));
		if (upperBound !== undefined && (r.lower === undefined || compareMaven(r.lower, upperBound) < 0)) throw new Error(`범위가 겹칩니다: ${spec}`);
		restrictions.push(r);
		upperBound = r.upper;
		process = process.slice(index + 1).trim();
		if (process.startsWith(',')) process = process.slice(1).trim();
	}
	if (process) {
		if (restrictions.length) throw new Error(`여러 범위를 쓸 때는 모두 괄호로 감싸야 합니다: ${spec}`);
		return { restrictions: [{ lowerInc: false, upperInc: false }], recommended: process };
	}
	return { restrictions };
}
function parseRestriction(spec: string): Restriction {
	const lowerInc = spec[0] === '[';
	const upperInc = spec.at(-1) === ']';
	const body = spec.slice(1, -1).trim();
	const comma = body.indexOf(',');
	if (comma < 0) {
		if (!lowerInc || !upperInc) throw new Error(`버전 하나만 쓸 때는 [ ] 로 감싸야 합니다: ${spec}`);
		return { lower: body, lowerInc: true, upper: body, upperInc: true };
	}
	const lo = body.slice(0, comma).trim(), hi = body.slice(comma + 1).trim();
	const r: Restriction = { lower: lo || undefined, lowerInc, upper: hi || undefined, upperInc };
	if (r.lower && r.upper) {
		const c = compareMaven(r.upper, r.lower);
		if (c < 0 || (c === 0 && (!lowerInc || !upperInc))) throw new Error(`위 끝이 아래 끝보다 작습니다: ${spec}`);
	}
	return r;
}
export function inRestriction(r: Restriction, v: string, cmp: (a: string, b: string) => number): boolean {
	if (r.lower !== undefined) {
		const c = cmp(r.lower, v);
		if (c > 0 || (c === 0 && !r.lowerInc)) return false;
	}
	if (r.upper !== undefined) {
		const c = cmp(r.upper, v);
		if (c < 0 || (c === 0 && !r.upperInc)) return false;
	}
	return true;
}
export const mavenContains = (r: MavenRange, v: string) => r.restrictions.some((x) => inRestriction(x, v, compareMaven));

// ════════ Gradle ════════

const GRADLE_SPECIAL: Record<string, number> = { dev: -1, rc: 1, snapshot: 2, final: 3, ga: 4, release: 5, sp: 6 };
/** Gradle VersionParser: . - _ + 로 나누고, 숫자와 글자 사이도 나눈다 */
export function gradleParts(v: string): string[] {
	const parts: string[] = [];
	let cur = '';
	let digit: boolean | null = null;
	for (const ch of v) {
		if ('.-_+'.includes(ch)) {
			if (cur) parts.push(cur);
			cur = '';
			digit = null;
			continue;
		}
		const d = ch >= '0' && ch <= '9';
		if (digit !== null && d !== digit && cur) {
			parts.push(cur);
			cur = '';
		}
		cur += ch;
		digit = d;
	}
	if (cur) parts.push(cur);
	return parts;
}
const isNum = (s: string) => /^\d+$/.test(s);
/** DefaultVersionComparator 그대로: 특별한 글자(dev·rc·snapshot·final·ga·release·sp)가 걸리면 그 자리에서 결과를 낸다 (RC 와 rc 는 뒤를 보지 않고 같음) */
export function compareGradle(a: string, b: string): number {
	const x = gradleParts(a), y = gradleParts(b);
	let i = 0;
	for (; i < x.length && i < y.length; i++) {
		const p = x[i], q = y[i];
		if (p === q) continue;
		const pn = isNum(p), qn = isNum(q);
		if (pn && !qn) return 1;
		if (qn && !pn) return -1;
		if (pn && qn) {
			const u = BigInt(p), w = BigInt(q);
			if (u === w) continue;
			return u < w ? -1 : 1;
		}
		const s1 = GRADLE_SPECIAL[p.toLowerCase()], s2 = GRADLE_SPECIAL[q.toLowerCase()];
		if (s1 !== undefined) return sign(s1 - (s2 ?? 0));
		if (s2 !== undefined) return sign(-s2);
		return sign(javaCmp(p, q));
	}
	if (i < x.length) return isNum(x[i]) ? 1 : -1;
	if (i < y.length) return isNum(y[i]) ? -1 : 1;
	return 0;
}

export type GradleSelector =
	| { kind: 'exact'; version: string }
	| { kind: 'prefix'; prefix: string }
	| { kind: 'latest'; status: string }
	| { kind: 'range'; r: Restriction };
// VersionRangeSelector 의 정규식: 아래 끝 없음은 ( 만, 위 끝 없음은 ) 만 된다 (],1.1] 은 범위가 아니라 그 글자 그대로의 버전)
const GX = '[^\\s,\\[\\]\\(\\)]+';
const G_FINITE = new RegExp(`^[\\[\\]\\(]\\s*(${GX})\\s*,\\s*(${GX})\\s*[\\]\\[\\)]$`);
const G_LOWER_INF = new RegExp(`^\\(\\s*,\\s*(${GX})\\s*[\\]\\[\\)]$`);
const G_UPPER_INF = new RegExp(`^[\\[\\]\\(]\\s*(${GX})\\s*,\\s*\\)$`);
const G_SINGLE = new RegExp(`^\\[\\s*(${GX})\\]$`);
export function parseGradleSelector(s: string): GradleSelector {
	const t = s.trim();
	if (!t) throw new Error('버전이 비었습니다');
	if (t.endsWith('+')) return { kind: 'prefix', prefix: t.slice(0, -1) };
	if (/^latest\./.test(t)) return { kind: 'latest', status: t.slice(7) };
	const li = t.startsWith('['), ui = t.endsWith(']');
	let m;
	if ((m = G_FINITE.exec(t))) return { kind: 'range', r: { lower: m[1], lowerInc: li, upper: m[2], upperInc: ui } };
	if ((m = G_LOWER_INF.exec(t))) return { kind: 'range', r: { lowerInc: false, upper: m[1], upperInc: ui } };
	if ((m = G_UPPER_INF.exec(t))) return { kind: 'range', r: { lower: m[1], lowerInc: li, upperInc: false } };
	if ((m = G_SINGLE.exec(t))) return { kind: 'range', r: { lower: m[1], lowerInc: true, upper: m[1], upperInc: true } };
	return { kind: 'exact', version: t };
}
export function gradleAccepts(sel: GradleSelector, v: string): boolean {
	if (sel.kind === 'exact') return sel.version === v;
	if (sel.kind === 'prefix') return v.startsWith(sel.prefix);
	if (sel.kind === 'latest') return true;
	const r = sel.r;
	if (r.lower !== undefined && compareGradle(v, r.lower) < (r.lowerInc ? 0 : 1)) return false;
	if (r.upper !== undefined) {
		const c = compareGradle(v, r.upper);
		// 위 끝을 빼는 범위는 그 글자로 시작하는 버전(2.0 보다 낮은 2.0-rc1 같은 것)도 뺀다
		if (r.upperInc ? c > 0 : c > -1 || v.startsWith(r.upper)) return false;
	}
	return true;
}

// ════════ 공통 ════════

export const compareFor = (s: Scheme) => (s === 'maven' ? compareMaven : s === 'gradle' ? compareGradle : (a: string, b: string) => {
	const x = parseSemver(a), y = parseSemver(b);
	if (!x || !y) throw new Error(`SemVer 가 아닙니다: ${!x ? a : b}`);
	return compareSemver(x, y);
});

/** 범위 → 받아들이는지 함수와 쉬운 설명 */
export type Matcher = { accepts: (v: string) => boolean; explain: string[]; normalized?: string; notes: string[] };

const restrictionText = (r: Restriction) => {
	const lo = r.lower === undefined ? '' : `${r.lower} ${r.lowerInc ? '이상' : '초과'}`;
	const hi = r.upper === undefined ? '' : `${r.upper} ${r.upperInc ? '이하' : '미만'}`;
	if (r.lower !== undefined && r.lower === r.upper) return `정확히 ${r.lower}`;
	return [lo, hi].filter(Boolean).join(', ') || '모든 버전';
};
const compText = (c: Comparator) => (!c.v ? '모든 버전' : `${c.v.version} ${{ '': '과 같음', '<': '미만', '<=': '이하', '>': '초과', '>=': '이상' }[c.op]}`);

export function matcher(scheme: Scheme, range: string, includePrerelease = false): Matcher {
	const notes: string[] = [];
	if (scheme === 'npm') {
		const r = parseNpmRange(range);
		const explain = r.sets.map((set) => (set.length === 1 && isNullSet(set[0]) ? '아무 버전도 맞지 않음' : set.map(compText).join(', ')));
		if (!includePrerelease && r.sets.some((s) => s.some((c) => c.v?.pre.length))) notes.push('프리릴리스(-rc 등)는 같은 major.minor.patch 에 프리릴리스가 적힌 범위에서만 맞습니다');
		else if (!includePrerelease) notes.push('프리릴리스(-alpha·-rc 등)는 맞지 않는 것으로 봅니다 (npm 기본, --include-prerelease 로 바꿈)');
		return {
			accepts: (v) => {
				const s = parseSemver(v);
				return !!s && npmSatisfies(s, r, includePrerelease);
			},
			explain,
			normalized: r.text,
			notes
		};
	}
	if (scheme === 'maven') {
		const r = parseMavenRange(range);
		if (r.recommended) notes.push(`괄호 없는 ${r.recommended} 는 "권장 버전"이라 충돌하면 다른 버전으로 바뀔 수 있습니다. 꼭 그 버전이어야 하면 [${r.recommended}] 로 쓰세요`);
		return {
			accepts: (v) => (r.recommended ? true : mavenContains(r, v)),
			explain: r.recommended ? [`권장 ${r.recommended} (아무 버전이나 가능)`] : r.restrictions.map(restrictionText),
			notes
		};
	}
	const sel = parseGradleSelector(range);
	if (sel.kind === 'latest') notes.push(`latest.${sel.status} 는 저장소 메타데이터의 상태(release·milestone·integration)를 봐야 해서 여기서는 모든 버전을 맞는다고 봅니다`);
	if (sel.kind === 'exact' && /^[\][(]/.test(sel.version)) notes.push(`"${sel.version}" 는 Gradle 범위 문법이 아니라 그 글자 그대로의 버전으로 읽힙니다 (아래 끝이 없으면 "(,", 위 끝이 없으면 ",)")`);
	if (sel.kind === 'prefix' && sel.prefix && !/[.\-_]$/.test(sel.prefix)) notes.push(`"${sel.prefix}+" 는 글자 앞부분만 봅니다: ${sel.prefix}0 과 ${sel.prefix}9 도 맞습니다`);
	if (sel.kind === 'exact') notes.push('Gradle 은 버전 하나를 쓰면 "이 버전 이상 중 충돌 해결로 가장 높은 것"이 됩니다 (Maven 과 다름). 고정하려면 strictly 를 쓰세요');
	return {
		accepts: (v) => gradleAccepts(sel, v),
		explain:
			sel.kind === 'exact'
				? [`${sel.version} (충돌하면 더 높은 버전으로 올라갈 수 있음)`]
				: sel.kind === 'prefix'
					? [sel.prefix ? `"${sel.prefix}" 로 시작하는 버전 중 가장 높은 것` : '가장 높은 버전']
					: sel.kind === 'latest'
						? [`상태가 ${sel.status} 인 가장 최근 버전`]
						: [restrictionText(sel.r) + (sel.r.upper !== undefined && !sel.r.upperInc ? ` (${sel.r.upper}-rc1 처럼 ${sel.r.upper} 로 시작하는 버전도 뺌)` : '')],
		notes
	};
}

/** 범위에 맞는 버전들과 가장 높은 것 */
export function evaluate(scheme: Scheme, range: string, versions: string[], includePrerelease = false) {
	const m = matcher(scheme, range, includePrerelease);
	const cmp = scheme === 'npm' ? (a: string, b: string) => compareSemver(parseSemver(a)!, parseSemver(b)!) : compareFor(scheme);
	const invalid = scheme === 'npm' ? versions.filter((v) => !parseSemver(v)) : [];
	const ok = versions.filter((v) => !invalid.includes(v));
	const sorted = [...ok].sort(cmp);
	const matched = sorted.filter(m.accepts);
	// node-semver maxSatisfying 처럼: 입력 순서로 보며 더 큰 것만 바꾼다 (1.2.3 과 1.2.3+build 는 같아 먼저 온 것)
	let best: string | undefined = matched.at(-1);
	if (scheme === 'npm') {
		best = undefined;
		for (const v of ok) if (m.accepts(v) && (best === undefined || cmp(v, best) > 0)) best = v;
	}
	return { ...m, sorted, matched, best, invalid };
}
