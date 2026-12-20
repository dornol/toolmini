/**
 * cron 표현식 파서 · 다음 실행 시각 계산 · 한국어 설명 · 방언 변환
 *  - unix   : 분 시 일 월 요일 (crontab, Kubernetes CronJob, GitHub Actions)
 *  - spring : 초 분 시 일 월 요일 (Spring @Scheduled / CronExpression, 요일 MON=1…SUN=7, 0도 일요일)
 *  - quartz : 초 분 시 일 월 요일 [년] (Quartz, 요일 SUN=1…SAT=7, 일·요일 중 하나는 ?)
 */

export type Dialect = 'unix' | 'spring' | 'quartz';
export const DIALECTS: { id: Dialect; label: string; fields: string }[] = [
	{ id: 'unix', label: 'Unix (crontab)', fields: '분 시 일 월 요일' },
	{ id: 'spring', label: 'Spring', fields: '초 분 시 일 월 요일' },
	{ id: 'quartz', label: 'Quartz', fields: '초 분 시 일 월 요일 [년]' }
];

type FieldKey = 'second' | 'minute' | 'hour' | 'dom' | 'month' | 'dow' | 'year';
export const FIELD_LABEL: Record<FieldKey, string> = { second: '초', minute: '분', hour: '시', dom: '일', month: '월', dow: '요일', year: '년' };

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
export const DOW_KO = ['일', '월', '화', '수', '목', '금', '토'];

export type DomSpec = { days: boolean[]; last: boolean; lastOffsets: number[]; nearest: number[]; lastWeekday: boolean };
export type DowSpec = { days: boolean[]; lastOf: number[]; nth: [number, number][] };

export type CronField = { key: FieldKey; raw: string };
export type Cron = {
	dialect: Dialect;
	source: string;
	expanded: string; // 매크로를 푼 식
	fields: CronField[];
	second: boolean[];
	minute: boolean[];
	hour: boolean[];
	dom: DomSpec;
	month: boolean[]; // 1..12
	dow: DowSpec; // 0=일 … 6=토
	year: Set<number> | null;
	domAny: boolean; // * 또는 ?
	dowAny: boolean;
	/** 날짜와 요일을 모두 지정했을 때 '또는'(Unix) / '그리고'(Spring) */
	combine: 'and' | 'or';
};

export class CronError extends Error {
	field?: FieldKey;
	constructor(message: string, field?: FieldKey) {
		super(message);
		this.field = field;
	}
}

const MACROS: Record<Dialect, Record<string, string>> = {
	unix: { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' },
	spring: { '@yearly': '0 0 0 1 1 *', '@annually': '0 0 0 1 1 *', '@monthly': '0 0 0 1 * *', '@weekly': '0 0 0 * * 0', '@daily': '0 0 0 * * *', '@midnight': '0 0 0 * * *', '@hourly': '0 0 * * * *' },
	quartz: {}
};

/** 필드 수로 방언 추측 (6개는 Spring으로) */
export function detectDialect(expr: string): Dialect {
	const s = expr.trim();
	if (s.startsWith('@')) return 'unix';
	const n = s.split(/\s+/).length;
	return n === 5 ? 'unix' : n === 7 ? 'quartz' : 'spring';
}

type Range = { min: number; max: number; names?: string[]; nameBase?: number };

function rangeOf(d: Dialect, key: FieldKey): Range {
	switch (key) {
		case 'second':
		case 'minute':
			return { min: 0, max: 59 };
		case 'hour':
			return { min: 0, max: 23 };
		case 'dom':
			return { min: 1, max: 31 };
		case 'month':
			return { min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 };
		case 'year':
			return { min: 1970, max: 2099 };
		case 'dow':
			// 각 방언의 '원래 숫자' 범위 (내부 0=일로 바꾸기 전)
			if (d === 'quartz') return { min: 1, max: 7, names: DOW_NAMES, nameBase: 1 };
			if (d === 'spring') return { min: 0, max: 7, names: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'], nameBase: 1 };
			return { min: 0, max: 7, names: DOW_NAMES, nameBase: 0 };
	}
}

/** 방언의 요일 숫자 → 내부(0=일) */
function dowToInternal(d: Dialect, v: number) {
	if (d === 'quartz') return v - 1;
	return v % 7; // unix 0/7=일, spring 7=일(0도 일)
}
/** 내부(0=일) → 방언 숫자 */
function dowFromInternal(d: Dialect, v: number) {
	if (d === 'quartz') return v + 1;
	if (d === 'spring') return v === 0 ? 7 : v;
	return v;
}

function num(tok: string, r: Range, key: FieldKey): number {
	const up = tok.toUpperCase();
	if (r.names) {
		const i = r.names.indexOf(up);
		if (i >= 0) return i + (r.nameBase ?? 0);
	}
	if (!/^\d+$/.test(tok)) throw new CronError(`'${tok}'은(는) ${FIELD_LABEL[key]} 값이 아닙니다`, key);
	const v = Number(tok);
	if (v < r.min || v > r.max) throw new CronError(`${FIELD_LABEL[key]} 값 ${v}이(가) 범위(${r.min}~${r.max})를 벗어났습니다`, key);
	return v;
}

const QUARTZ_MAX_STEP: Partial<Record<FieldKey, number>> = { second: 59, minute: 59, hour: 23, dom: 31, month: 12, dow: 7 };

/** 숫자 목록 필드 (* , - /) → 방언 숫자 값 목록 */
function parseValues(d: Dialect, key: FieldKey, text: string): number[] {
	const r = rangeOf(d, key);
	// Spring의 * 범위: 요일은 1~7 (월=1)
	const starMin = d === 'spring' && key === 'dow' ? 1 : d === 'unix' && key === 'dow' ? 0 : r.min;
	const starMax = d === 'unix' && key === 'dow' ? 7 : r.max;
	const out: number[] = [];
	for (const part of text.split(',')) {
		if (part === '') throw new CronError(`${FIELD_LABEL[key]}: 쉼표 사이가 비었습니다`, key);
		const [base, stepStr, extra] = part.split('/');
		if (extra !== undefined) throw new CronError(`${FIELD_LABEL[key]}: '/'가 두 번 있습니다`, key);
		let step = 1;
		if (stepStr !== undefined) {
			if (!/^\d+$/.test(stepStr) || Number(stepStr) === 0) throw new CronError(`${FIELD_LABEL[key]}: 간격 '${stepStr}'은(는) 1 이상의 숫자여야 합니다`, key);
			step = Number(stepStr);
			const limit = QUARTZ_MAX_STEP[key];
			if (d === 'quartz' && limit !== undefined && step > limit) throw new CronError(`${FIELD_LABEL[key]}: Quartz는 간격이 ${limit}보다 크면 오류입니다 (${step})`, key);
		}
		let lo: number, hi: number;
		if (base === '*' || (base === '?' && (key === 'dom' || key === 'dow'))) {
			lo = starMin;
			hi = starMax;
		} else if (base.includes('-')) {
			const [a, b, c] = base.split('-');
			if (c !== undefined || a === '' || b === '') throw new CronError(`${FIELD_LABEL[key]}: 범위 '${base}'를 해석할 수 없습니다`, key);
			lo = num(a, r, key);
			hi = num(b, r, key);
			if (d === 'spring' && key === 'dow' && lo === 7) lo = 0;
		} else {
			lo = num(base, r, key);
			hi = stepStr !== undefined ? starMax : lo; // 'a/n' = a부터 끝까지 n 간격
		}
		if (lo > hi) {
			if (d !== 'quartz') throw new CronError(`${FIELD_LABEL[key]}: 범위 시작(${lo})이 끝(${hi})보다 큽니다${d === 'unix' ? '' : ' — 넘어가는 범위는 Quartz만 지원'}`, key);
			// Quartz: 끝을 넘어 처음으로 이어지는 범위 (예: 22-2시)
			const span = r.max - r.min + 1;
			for (let v = lo; v <= hi + span; v += step) out.push(((v - r.min) % span) + r.min);
			continue;
		}
		for (let v = lo; v <= hi; v += step) out.push(v);
	}
	return out;
}

function bits(size: number, values: number[], offset = 0): boolean[] {
	const b = Array<boolean>(size).fill(false);
	for (const v of values) b[v - offset] = true;
	return b;
}

function parseDom(d: Dialect, text: string): DomSpec {
	const spec: DomSpec = { days: Array(32).fill(false), last: false, lastOffsets: [], nearest: [], lastWeekday: false };
	const parts = text.toUpperCase().split(',');
	for (const p of parts) {
		if (/[LW]/.test(p)) {
			if (d === 'unix') throw new CronError(`일: '${p}'(L/W)는 Spring·Quartz 문법입니다`, 'dom');
			if (d === 'quartz' && parts.length > 1) throw new CronError(`일: Quartz는 L·W를 다른 값과 함께 쓸 수 없습니다`, 'dom');
			let m: RegExpMatchArray | null;
			if (p === 'L') spec.last = true;
			else if (p === 'LW') spec.lastWeekday = true;
			else if ((m = p.match(/^L-(\d+)$/))) {
				const o = Number(m[1]);
				if (o < 1 || o > 30) throw new CronError(`일: 'L-${o}'의 숫자는 1~30이어야 합니다`, 'dom');
				spec.lastOffsets.push(o);
			} else if ((m = p.match(/^(\d+)W$/))) {
				const n = Number(m[1]);
				if (n < 1 || n > 31) throw new CronError(`일: '${p}'의 날짜는 1~31이어야 합니다`, 'dom');
				spec.nearest.push(n);
			} else throw new CronError(`일: '${p}'를 해석할 수 없습니다 (L, L-3, LW, 15W 형식)`, 'dom');
		} else for (const v of parseValues(d, 'dom', p)) spec.days[v] = true;
	}
	return spec;
}

function parseDow(d: Dialect, text: string): DowSpec {
	const spec: DowSpec = { days: Array(7).fill(false), lastOf: [], nth: [] };
	const r = rangeOf(d, 'dow');
	const parts = text.toUpperCase().split(',');
	const one = (tok: string) => dowToInternal(d, num(tok, r, 'dow'));
	for (const p of parts) {
		let m: RegExpMatchArray | null;
		if (/[L#]/.test(p)) {
			if (d === 'unix') throw new CronError(`요일: '${p}'(L/#)는 Spring·Quartz 문법입니다`, 'dow');
			if (d === 'quartz' && parts.length > 1) throw new CronError(`요일: Quartz는 L·#을 다른 값과 함께 쓸 수 없습니다`, 'dow');
			if (p === 'L' && d === 'quartz') spec.days[6] = true; // Quartz: L 단독 = 토요일
			else if ((m = p.match(/^(\w+)L$/))) spec.lastOf.push(one(m[1]));
			else if ((m = p.match(/^(\w+)#(\d+)$/))) {
				const k = Number(m[2]);
				if (k < 1 || k > 5) throw new CronError(`요일: '#${k}' — 몇째 주는 1~5여야 합니다`, 'dow');
				spec.nth.push([one(m[1]), k]);
			} else throw new CronError(`요일: '${p}'를 해석할 수 없습니다 (5L, FRI#2 형식)`, 'dow');
		} else for (const v of parseValues(d, 'dow', p)) spec.days[dowToInternal(d, v)] = true;
	}
	return spec;
}

export function parseCron(expr: string, dialect: Dialect): Cron {
	const source = expr.trim().replace(/\s+/g, ' ');
	if (!source) throw new CronError('표현식을 입력하세요');
	let expanded = source;
	if (source.startsWith('@')) {
		if (source === '@reboot') throw new CronError('@reboot는 부팅 시 한 번 실행이라 시각을 계산할 수 없습니다');
		const m = MACROS[dialect][source.toLowerCase()];
		if (!m) throw new CronError(dialect === 'quartz' ? 'Quartz는 @daily 같은 매크로를 지원하지 않습니다' : `알 수 없는 매크로 '${source}'`);
		expanded = m;
	}
	const toks = expanded.split(' ');
	const keys: FieldKey[] =
		dialect === 'unix' ? ['minute', 'hour', 'dom', 'month', 'dow'] : dialect === 'spring' ? ['second', 'minute', 'hour', 'dom', 'month', 'dow'] : ['second', 'minute', 'hour', 'dom', 'month', 'dow', 'year'];
	const need = dialect === 'unix' ? '5개' : dialect === 'spring' ? '6개' : '6~7개';
	if (toks.length !== keys.length && !(dialect === 'quartz' && toks.length === 6)) {
		const hint =
			dialect === 'unix' && toks.length === 6 ? ' — 초가 있는 6필드 식이면 Spring을 선택하세요' : dialect === 'spring' && toks.length === 5 ? ' — 5필드 식이면 Unix를 선택하세요 (Spring은 맨 앞에 초가 필요)' : '';
		throw new CronError(`필드가 ${toks.length}개입니다. ${DIALECTS.find((x) => x.id === dialect)!.label}은(는) ${need}(${DIALECTS.find((x) => x.id === dialect)!.fields})가 필요합니다${hint}`);
	}
	const f: Record<string, string> = {};
	keys.forEach((k, i) => (f[k] = toks[i] ?? '*'));
	const fields = keys.slice(0, toks.length).map((key) => ({ key, raw: f[key] }));

	for (const k of ['second', 'minute', 'hour', 'month', 'year'] as const) {
		if (f[k] === '?') throw new CronError(`${FIELD_LABEL[k]}: '?'는 일·요일 필드에만 쓸 수 있습니다`, k);
	}
	if (dialect === 'unix' && (f.dom === '?' || f.dow === '?')) throw new CronError(`'?'는 Spring·Quartz 문법입니다. Unix cron에서는 *를 쓰세요`, f.dom === '?' ? 'dom' : 'dow');
	if (dialect === 'quartz') {
		if (f.dom === '?' && f.dow === '?') throw new CronError('Quartz: 일과 요일을 둘 다 ?로 둘 수 없습니다', 'dow');
		if (f.dom !== '?' && f.dow !== '?') throw new CronError('Quartz: 일과 요일 중 하나는 반드시 ?여야 합니다 (예: 0 0 9 ? * MON-FRI)', 'dow');
	}
	const sec = dialect === 'unix' ? [0] : parseValues(dialect, 'second', f.second);
	const cron: Cron = {
		dialect,
		source,
		expanded,
		fields,
		second: bits(60, sec),
		minute: bits(60, parseValues(dialect, 'minute', f.minute)),
		hour: bits(24, parseValues(dialect, 'hour', f.hour)),
		dom: parseDom(dialect, f.dom),
		month: bits(13, parseValues(dialect, 'month', f.month)),
		dow: parseDow(dialect, f.dow),
		year: dialect === 'quartz' && f.year && f.year !== '*' ? new Set(parseValues(dialect, 'year', f.year)) : null,
		domAny: false,
		dowAny: false,
		combine: 'and'
	};
	const d = cron.dom, w = cron.dow;
	cron.domAny = f.dom === '?' || (d.days.slice(1).every(Boolean) && !d.last && !d.lastOffsets.length && !d.nearest.length && !d.lastWeekday);
	cron.dowAny = f.dow === '?' || (w.days.every(Boolean) && !w.lastOf.length && !w.nth.length);
	// Unix(vixie cron): 일·요일 중 하나라도 *로 시작하면 AND, 둘 다 *로 시작하지 않으면 OR
	if (dialect === 'unix' && !f.dom.startsWith('*') && !f.dow.startsWith('*')) {
		cron.combine = 'or';
		// 한쪽이 전체(1-31 등)면 OR이라 결국 매일
		if (cron.domAny || cron.dowAny) cron.domAny = cron.dowAny = true;
	}
	return cron;
}

// ── 날짜 계산 (달력 연산은 UTC Date로) ──

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const weekday = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

function nearestWeekday(y: number, m: number, n: number): number | null {
	const last = daysIn(y, m);
	// 그 달에 없는 날(6월의 31W)은 실행하지 않는다 (Spring·Quartz 모두, 실제 구현으로 확인)
	if (n > last) return null;
	const w = weekday(y, m, n);
	if (w === 6) return n === 1 ? 3 : n - 1;
	if (w === 0) return n === last ? n - 2 : n + 1;
	return n;
}

function lastWeekdayOf(y: number, m: number) {
	let d = daysIn(y, m);
	while (weekday(y, m, d) === 0 || weekday(y, m, d) === 6) d--;
	return d;
}

function domMatches(s: DomSpec, y: number, m: number, d: number, dialect: Dialect) {
	if (s.days[d]) return true;
	const last = daysIn(y, m);
	if (s.last && d === last) return true;
	if (s.lastOffsets.some((o) => d === last - o)) return true;
	if (s.lastWeekday && d === lastWeekdayOf(y, m)) return true;
	if (!s.nearest.length) return false;
	if (dialect === 'spring') {
		// Spring: 지정일이 말일이면서 일요일이면 다음 달로 넘어갔다가 버려져 그 달은 실행되지 않는다
		return s.nearest.some((n) => !(n === last && weekday(y, m, n) === 0) && nearestWeekday(y, m, n) === d);
	}
	return s.nearest.some((n) => nearestWeekday(y, m, n) === d);
}

function dowMatches(s: DowSpec, y: number, m: number, d: number) {
	const w = weekday(y, m, d);
	if (s.days[w]) return true;
	if (s.lastOf.includes(w) && d + 7 > daysIn(y, m)) return true;
	return s.nth.some(([dw, k]) => dw === w && Math.ceil(d / 7) === k);
}

export function dayMatches(c: Cron, y: number, m: number, d: number) {
	if (!c.month[m]) return false;
	if (c.year && !c.year.has(y)) return false;
	const a = domMatches(c.dom, y, m, d, c.dialect);
	const b = dowMatches(c.dow, y, m, d);
	return c.combine === 'or' ? a || b : a && b;
}

// ── 시간대: 벽시계 시각 ↔ 순간 ──

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
	let f = fmtCache.get(tz);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
		fmtCache.set(tz, f);
	}
	return f;
}

export type Wall = { y: number; mo: number; d: number; h: number; mi: number; s: number };

export function toWall(t: number, tz: string): Wall {
	const p: Record<string, number> = {};
	for (const x of fmt(tz).formatToParts(new Date(t))) if (x.type !== 'literal') p[x.type] = Number(x.value);
	return { y: p.year, mo: p.month, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

const wallUtc = (w: Wall) => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
const offsetAt = (t: number, tz: string) => wallUtc(toWall(t, tz)) - Math.floor(t / 1000) * 1000;

/** 벽시계 시각 → 순간들. 없는 시각(서머타임 시작)은 [], 두 번 오는 시각(서머타임 끝)은 2개 */
export function wallInstants(w: Wall, tz: string): number[] {
	const u = wallUtc(w);
	const cands = [u - offsetAt(u - 864e5 / 2, tz), u - offsetAt(u + 864e5 / 2, tz)].filter((t) => wallUtc(toWall(t, tz)) === u);
	return [...new Set(cands)].sort((a, b) => a - b);
}

export function fromWall(w: Wall, tz: string): number | null {
	return wallInstants(w, tz)[0] ?? null;
}

/**
 * crontab 의 "와일드카드 작업": 분이나 시 필드가 * 로 시작 (vixie cron·cronie 의 MIN_STAR·HR_STAR).
 * 서머타임 전환 때 이런 작업은 벽시계 그대로 돌고, 나머지(시각을 정한 작업)는 한 번만 돈다.
 */
export function isWildcardJob(c: Cron) {
	const raw = (k: string) => c.fields.find((f) => f.key === k)?.raw ?? '';
	return raw('minute').startsWith('*') || raw('hour').startsWith('*');
}

/** 시계가 앞으로 건너뛰는 순간 (없는 벽시계 시각 w 를 지나는 때) */
function jumpInstant(w: Wall, tz: string): number {
	const u = wallUtc(w);
	let lo = u - offsetAt(u + 864e5 / 2, tz); // 전환 전 (나중 오프셋으로 계산하면 더 이른 순간)
	let hi = u - offsetAt(u - 864e5 / 2, tz); // 전환 후
	const before = offsetAt(lo, tz);
	while (hi - lo > 1000) {
		const mid = Math.floor((lo + hi) / 2000) * 1000;
		if (offsetAt(mid, tz) === before) lo = mid;
		else hi = mid;
	}
	return hi;
}

/**
 * 서머타임 전환 때 실제 구현의 동작 (모두 실제로 돌려 확인):
 * - Quartz 2.5: 두 번 오는 시각은 나중 한 번, 없는 시각은 건너뜀
 * - Spring 7: 순간 기준으로 1시간씩 넘기며 찾으므로 전환 폭이 1시간의 배수일 때만 두 번 실행, 없는 시각은 건너뜀
 * - crontab(Debian cron·cronie): 두 번 오는 시각은 시각을 정한 작업은 처음 한 번, 와일드카드 작업은 두 번.
 *   없는 시각은 시각을 정한 작업은 시계가 건너뛰는 순간 한 번 몰아서 실행, 와일드카드 작업은 건너뜀
 */
function pickInstants(c: Cron, ts: number[], w: Wall, tz: string): number[] {
	if (c.dialect === 'unix') {
		const wild = isWildcardJob(c);
		if (ts.length === 0) return wild ? [] : [jumpInstant(w, tz)];
		if (ts.length === 2) return wild ? ts : [ts[0]];
		return ts;
	}
	if (ts.length < 2) return ts;
	if (c.dialect === 'spring') return (ts[1] - ts[0]) % 3_600_000 === 0 ? ts : [ts[0]];
	return [ts[1]];
}

/** 시간대에 서머타임이 있는지 (올해 1월·7월 오프셋 비교) */
export function hasDst(tz: string, year = new Date().getFullYear()) {
	return offsetAt(Date.UTC(year, 0, 1), tz) !== offsetAt(Date.UTC(year, 6, 1), tz);
}

/** after 이후(초과) 실행 시각 count개 */
export function nextRuns(c: Cron, after: number, count: number, tz: string): { times: number[]; exhausted: boolean } {
	const times: number[] = [];
	const start = toWall(Math.floor(after / 1000) * 1000 + 1000, tz);
	let y = start.y, m = start.mo, d = start.d;
	let first = true;
	const maxYear = c.year ? Math.max(...c.year) : start.y + 400; // 2월 29일·요일 조합도 400년 안에 반복
	const hours = c.hour.flatMap((b, i) => (b ? [i] : []));
	const mins = c.minute.flatMap((b, i) => (b ? [i] : []));
	const secs = c.second.flatMap((b, i) => (b ? [i] : []));
	while (times.length < count && y <= maxYear) {
		if ((c.year && !c.year.has(y)) || !c.month[m]) {
			// 다음 달 1일로
			m++;
			if (m > 12) ((m = 1), y++);
			d = 1;
			first = false;
			continue;
		}
		if (dayMatches(c, y, m, d)) {
			// 서머타임이 끝나는 날은 한 벽시계 시각이 두 순간이 되므로, 하루치를 모아 순간 순서로 낸다
			const day: number[] = [];
			outer: for (const h of hours) {
				if (first && h < start.h) continue;
				for (const mi of mins) {
					if (first && h === start.h && mi < start.mi) continue;
					for (const s of secs) {
						if (first && h === start.h && mi === start.mi && s < start.s) continue;
						const w = { y, mo: m, d, h, mi, s };
						for (const t of pickInstants(c, wallInstants(w, tz), w, tz)) if (t > after) day.push(t);
						if (day.length >= count * 2) break outer;
					}
				}
			}
			for (const t of day.sort((a, b) => a - b)) if (times.length < count) times.push(t);
		}
		first = false;
		d++;
		if (d > daysIn(y, m)) {
			d = 1;
			m++;
			if (m > 12) ((m = 1), y++);
		}
	}
	return { times, exhausted: times.length < count };
}

// ── 한국어 설명 ──

const list = (b: boolean[], offset = 0) => b.flatMap((v, i) => (v ? [i + offset] : []));

/** 숫자 집합 → "1~5", "0, 15, 30, 45", "5마다" 같은 구 */
function setPhrase(vals: number[], min: number, max: number, unit: string, fmtv: (v: number) => string = String): string {
	if (vals.length === max - min + 1) return `매${unit}`;
	if (vals.length > 2) {
		const step = vals[1] - vals[0];
		const arith = vals.every((v, i) => i === 0 || v - vals[i - 1] === step);
		if (arith && step > 1 && vals[0] - min < step && max - vals[vals.length - 1] < step) {
			// 날짜·월은 '2일마다'보다 시작점을 밝히는 편이 정확하다 (1, 3, 5…일)
			if (unit === '일' || unit === '월') return `${fmtv(vals[0])}${unit}부터 ${step}${unit} 간격`;
			return vals[0] === min ? `${step}${unit}마다` : `${fmtv(vals[0])}${unit}부터 ${step}${unit}마다`;
		}
		if (arith && step > 1) return `${fmtv(vals[0])}~${fmtv(vals[vals.length - 1])}${unit} 사이 ${step}${unit}마다`;
	}
	// 연속 구간 묶기
	const groups: string[] = [];
	for (let i = 0; i < vals.length; ) {
		let j = i;
		while (j + 1 < vals.length && vals[j + 1] === vals[j] + 1) j++;
		groups.push(j - i >= 2 ? `${fmtv(vals[i])}~${fmtv(vals[j])}${unit}` : vals.slice(i, j + 1).map((v) => fmtv(v) + unit).join(', '));
		i = j + 1;
	}
	return groups.join(', ');
}

const pad = (n: number) => String(n).padStart(2, '0');

function timePhrase(c: Cron): string {
	const H = list(c.hour), M = list(c.minute), S = list(c.second);
	const showSec = !(S.length === 1 && S[0] === 0);
	// 모두 한 값: 09:30(:15)
	if (H.length <= 6 && M.length === 1 && S.length === 1) {
		return H.map((h) => `${pad(h)}:${pad(M[0])}${showSec ? ':' + pad(S[0]) : ''}`).join(', ');
	}
	const parts: string[] = [];
	const allH = H.length === 24, allM = M.length === 60, allS = S.length === 60;
	if (!allH) parts.push(setPhrase(H, 0, 23, '시'));
	if (allM && allS) parts.push('매초');
	else if (allM) parts.push(S.length === 1 || !showSec ? '매분' : '');
	else if (M.length === 1 && M[0] === 0 && !allH) parts.push('정각');
	else if (M.length === 1) parts.push(allH ? (M[0] === 0 ? '매시 정각' : `매시 ${M[0]}분`) : `${M[0]}분`);
	else parts.push(setPhrase(M, 0, 59, '분'));
	if (showSec && !(allM && allS)) parts.push(S.length === 1 ? `${S[0]}초` : setPhrase(S, 0, 59, '초'));
	return parts.filter(Boolean).join(' ');
}

function dayPhrase(c: Cron): string {
	const dowVals = list(c.dow.days);
	const domVals = list(c.dom.days);
	const dowSpecial = c.dow.lastOf.length || c.dow.nth.length;
	const domSpecial = c.dom.last || c.dom.lastOffsets.length || c.dom.nearest.length || c.dom.lastWeekday;
	const dowAll = dowVals.length === 7 && !dowSpecial;
	const domAll = domVals.length === 31 && !domSpecial;

	const dowText = () => {
		const out: string[] = [];
		const key = dowVals.join(',');
		if (key === '1,2,3,4,5') out.push('평일(월~금)');
		else if (key === '0,6') out.push('주말(토·일)');
		else if (dowVals.length && dowVals.length < 7) {
			const v = [...dowVals.filter((x) => x !== 0), ...(dowVals.includes(0) ? [0] : [])]; // 월요일부터
			const contiguous = v.length > 2 && v.every((x, i) => i === 0 || (x || 7) - (v[i - 1] || 7) === 1);
			out.push(contiguous ? `${DOW_KO[v[0]]}~${DOW_KO[v[v.length - 1]]}요일` : v.map((x) => DOW_KO[x]).join('·') + '요일');
		}
		const ord = ['', '첫째', '둘째', '셋째', '넷째', '다섯째'];
		for (const [w, k] of c.dow.nth) out.push(`${ord[k]} ${DOW_KO[w]}요일`);
		for (const w of c.dow.lastOf) out.push(`마지막 ${DOW_KO[w]}요일`);
		return out.join(', ');
	};
	const domText = () => {
		const out: string[] = [];
		if (domVals.length && domVals.length < 31) out.push(setPhrase(domVals, 1, 31, '일'));
		if (c.dom.last) out.push('마지막 날');
		for (const o of c.dom.lastOffsets) out.push(`말일 ${o}일 전`);
		if (c.dom.lastWeekday) out.push('마지막 평일');
		for (const n of c.dom.nearest) out.push(`${n}일에 가장 가까운 평일`);
		return out.join(', ');
	};

	const domPart = c.domAny || domAll ? '' : domText();
	const dowPart = c.dowAny || dowAll ? '' : dowText();
	const monthly = (s: string) => (/(째|마지막)/.test(s) ? '매월 ' + s : s);
	if (!domPart && !dowPart) return '매일';
	if (!domPart) return dowSpecial ? monthly(dowPart) : /^(평일|주말)/.test(dowPart) ? dowPart : '매주 ' + dowPart;
	if (!dowPart) return '매월 ' + domPart;
	return c.combine === 'or' ? `매월 ${domPart} 또는 ${dowPart}` : `매월 ${domPart} 중 ${dowPart}인 날`;
}

export function describe(c: Cron): string {
	const months = list(c.month).filter((x) => x >= 1);
	const yearTxt = c.year ? setPhrase([...c.year].sort((a, b) => a - b), 1970, 2099, '년') + ' ' : '';
	let day = dayPhrase(c);
	if (months.length < 12) {
		const mt = months.length <= 6 ? months.join(', ') + '월' : setPhrase(months, 1, 12, '월');
		day = day === '매일' ? `${mt} 매일` : `${mt} ${day.replace(/^매월 /, '')}`;
		if (!yearTxt) day = '매년 ' + day;
	}
	const time = timePhrase(c);
	// '매일 5분마다' → '5분마다' (시간이 모든 시를 도는 경우)
	if (day === '매일' && c.hour.every(Boolean) && !yearTxt) day = '';
	return `${yearTxt}${day} ${time}`.replace(/\s+/g, ' ').trim();
}

/** 필드별 해석 표 */
export function fieldMeanings(c: Cron): { label: string; raw: string; meaning: string }[] {
	return c.fields.map(({ key, raw }) => {
		let meaning = '';
		switch (key) {
			case 'second':
				meaning = setPhrase(list(c.second), 0, 59, '초');
				break;
			case 'minute':
				meaning = setPhrase(list(c.minute), 0, 59, '분');
				break;
			case 'hour':
				meaning = setPhrase(list(c.hour), 0, 23, '시');
				break;
			case 'month':
				meaning = setPhrase(list(c.month).filter((x) => x >= 1), 1, 12, '월');
				break;
			case 'year':
				meaning = c.year ? setPhrase([...c.year].sort((a, b) => a - b), 1970, 2099, '년') : '매년';
				break;
			case 'dom':
				meaning = raw === '?' ? '지정 안 함 (요일로 결정)' : c.domAny ? '매일' : dayPhrase({ ...c, dowAny: true }).replace(/^매월 /, '');
				break;
			case 'dow':
				meaning = raw === '?' ? '지정 안 함 (일로 결정)' : c.dowAny ? '모든 요일' : dayPhrase({ ...c, domAny: true }).replace(/^매주 |^매월 /, '');
				break;
		}
		return { label: FIELD_LABEL[key], raw, meaning };
	});
}

// ── 방언 변환 ──

/** 값 집합 → 짧은 cron 필드 문자열 */
function compress(vals: number[], min: number, max: number): string {
	if (!vals.length) return '';
	if (vals.length === max - min + 1) return '*';
	if (vals.length > 2) {
		const step = vals[1] - vals[0];
		if (vals.every((v, i) => i === 0 || v - vals[i - 1] === step) && vals[0] === min && max - vals[vals.length - 1] < step) return `*/${step}`;
	}
	const out: string[] = [];
	for (let i = 0; i < vals.length; ) {
		let j = i;
		while (j + 1 < vals.length && vals[j + 1] === vals[j] + 1) j++;
		out.push(j - i >= 2 ? `${vals[i]}-${vals[j]}` : vals.slice(i, j + 1).join(','));
		i = j + 1;
	}
	return out.join(',');
}

function domField(c: Cron, target: Dialect): string {
	const parts: string[] = [];
	const days = list(c.dom.days);
	if (days.length) parts.push(compress(days, 1, 31));
	if (c.dom.last) parts.push('L');
	for (const o of c.dom.lastOffsets) parts.push(`L-${o}`);
	if (c.dom.lastWeekday) parts.push('LW');
	for (const n of c.dom.nearest) parts.push(`${n}W`);
	if (target === 'unix' && parts.some((p) => /[LW]/.test(p))) throw new CronError('L·W(말일·평일) 지정은 Unix cron으로 옮길 수 없습니다');
	if (target === 'quartz' && parts.length > 1 && parts.some((p) => /[LW]/.test(p))) throw new CronError('Quartz는 L·W를 다른 날짜와 함께 쓸 수 없습니다');
	return parts.join(',');
}

function dowField(c: Cron, target: Dialect): string {
	const vals = list(c.dow.days).map((v) => dowFromInternal(target, v)).sort((a, b) => a - b);
	const parts: string[] = [];
	if (vals.length) {
		const [lo, hi] = target === 'quartz' ? [1, 7] : target === 'spring' ? [1, 7] : [0, 6];
		parts.push(vals.length === 7 ? '*' : compress(vals, lo, hi));
	}
	for (const w of c.dow.lastOf) parts.push(`${dowFromInternal(target, w)}L`);
	for (const [w, k] of c.dow.nth) parts.push(`${dowFromInternal(target, w)}#${k}`);
	if (target === 'unix' && (c.dow.lastOf.length || c.dow.nth.length)) throw new CronError('L·#(마지막·몇째 요일) 지정은 Unix cron으로 옮길 수 없습니다');
	if (target === 'quartz' && parts.length > 1 && (c.dow.lastOf.length || c.dow.nth.length)) throw new CronError('Quartz는 L·#을 다른 요일과 함께 쓸 수 없습니다');
	return parts.join(',');
}

/** 다른 방언의 같은 의미 식. 한 식으로 안 되면 여러 개 또는 오류 */
export function convert(c: Cron, target: Dialect): { exprs: string[]; note?: string } {
	if (target === c.dialect) return { exprs: [c.expanded] };
	const secs = list(c.second);
	if (target === 'unix' && !(secs.length === 1 && secs[0] === 0)) throw new CronError('초 단위 지정은 Unix cron(분 단위)으로 옮길 수 없습니다');
	if (target !== 'quartz' && c.year) throw new CronError('년도 지정은 Quartz만 지원합니다');
	const sec = compress(secs, 0, 59);
	const min = compress(list(c.minute), 0, 59);
	const hour = compress(list(c.hour), 0, 23);
	const mon = compress(list(c.month).filter((x) => x >= 1), 1, 12);
	const dom = c.domAny ? '*' : domField(c, target);
	const dow = c.dowAny ? '*' : dowField(c, target);
	const head = target === 'unix' ? [min, hour] : [sec, min, hour];
	const tail = target === 'quartz' && c.year ? [compress([...c.year].sort((a, b) => a - b), 1970, 2099)] : [];
	const build = (dm: string, dw: string) => [...head, dm, mon, dw, ...tail].join(' ');

	const bothSet = !c.domAny && !c.dowAny;
	if (bothSet && c.combine === 'or' && target !== 'unix') {
		// Unix의 '일 또는 요일'은 두 식으로 나눈다
		return {
			exprs: target === 'quartz' ? [build(dom, '?'), build('?', dow)] : [build(dom, '*'), build('*', dow)],
			note: 'Unix는 일과 요일을 둘 다 지정하면 "또는"으로 동작해서, 같은 동작을 하려면 식 두 개가 필요합니다'
		};
	}
	if (bothSet && c.combine === 'and') {
		if (target === 'unix') throw new CronError('일과 요일을 둘 다 지정하면 Unix는 "또는"으로 동작해서 "그리고" 조건을 옮길 수 없습니다');
		if (target === 'quartz') throw new CronError('Quartz는 일과 요일을 동시에 지정할 수 없습니다 (하나는 ?)');
	}
	if (target === 'quartz') return { exprs: [c.dowAny ? build(dom, '?') : build('?', dow)] };
	return { exprs: [build(dom, dow)] };
}
