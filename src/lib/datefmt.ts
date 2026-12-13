// 날짜 포맷 패턴 테스터: Java DateTimeFormatter·SimpleDateFormat, MySQL DATE_FORMAT, PostgreSQL to_char, Python strftime, dayjs, date-fns 의
// 패턴을 글자 단위로 풀고, 샘플 시각을 그 구현과 똑같이 포맷하고, 흔한 함정(YYYY·DD·mm·hh·HH:MM)을 짚고, 다른 언어 패턴으로 옮긴다.
// 결과는 tests/fixtures/datefmt/make.sh 로 실제 구현(JDK 17, MySQL 8.4, PostgreSQL 16, Python 3, dayjs 1.11, date-fns 4)에서 받은 값과 맞춘다.

export type Dialect = 'java' | 'sdf' | 'mysql' | 'pg' | 'python' | 'dayjs' | 'datefns';
export type Loc = 'ko' | 'en';
export const DIALECTS: { id: Dialect; label: string; hint: string }[] = [
	{ id: 'java', label: 'Java DateTimeFormatter', hint: 'yyyy-MM-dd HH:mm:ss' },
	{ id: 'sdf', label: 'Java SimpleDateFormat', hint: 'yyyy-MM-dd HH:mm:ss' },
	{ id: 'mysql', label: 'MySQL DATE_FORMAT', hint: '%Y-%m-%d %H:%i:%s' },
	{ id: 'pg', label: 'PostgreSQL to_char', hint: 'YYYY-MM-DD HH24:MI:SS' },
	{ id: 'python', label: 'Python strftime', hint: '%Y-%m-%d %H:%M:%S' },
	{ id: 'dayjs', label: 'dayjs · moment', hint: 'YYYY-MM-DD HH:mm:ss' },
	{ id: 'datefns', label: 'date-fns', hint: 'yyyy-MM-dd HH:mm:ss' }
];

// ── 시각 ──

export type DT = { y: number; mo: number; d: number; h: number; mi: number; s: number; nanos: number; offset: number; zone?: string };

/** 2024-12-29T23:05:09.123456789+09:00[Asia/Seoul] 같은 ISO 문자열 (오프셋 없으면 +09:00) */
export function parseDT(s: string): DT | undefined {
	const m = /^\s*(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?(?:\[([^\]]+)\])?\s*$/.exec(s);
	if (!m) return;
	const off = m[8] === 'Z' ? 0 : m[8] ? (m[8][0] === '-' ? -1 : 1) * (+m[8].slice(1, 3) * 60 + +m[8].slice(-2)) : 540;
	const dt: DT = { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] ?? 0), nanos: +((m[7] ?? '') + '000000000').slice(0, 9), offset: off, zone: m[9] ?? (m[8] ? undefined : 'Asia/Seoul') };
	if (dt.mo < 1 || dt.mo > 12 || dt.d < 1 || dt.d > daysIn(dt.y, dt.mo) || dt.h > 23 || dt.mi > 59 || dt.s > 59) return;
	return dt;
}
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
/** 0=일요일 */
const dowOf = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const doyOf = (y: number, m: number, d: number) => (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 864e5 + 1;

function isoWeek(dt: DT): { year: number; week: number } {
	const t = new Date(Date.UTC(dt.y, dt.mo - 1, dt.d));
	const day = (t.getUTCDay() + 6) % 7;
	t.setUTCDate(t.getUTCDate() - day + 3);
	const year = t.getUTCFullYear();
	const first = new Date(Date.UTC(year, 0, 4));
	return { year, week: 1 + Math.round(((t.getTime() - first.getTime()) / 864e5 - 3 + ((first.getUTCDay() + 6) % 7)) / 7) };
}
/** 일요일 시작·1월 1일이 든 주가 1주 (Java Locale.KOREA·US, SimpleDateFormat, date-fns en-US) */
function sunWeek(dt: DT): { year: number; week: number } {
	const nextJan1Dow = dowOf(dt.y + 1, 1, 1);
	const startNext = Date.UTC(dt.y + 1, 0, 1) - nextJan1Dow * 864e5;
	if (Date.UTC(dt.y, dt.mo - 1, dt.d) >= startNext) return { year: dt.y + 1, week: 1 };
	return { year: dt.y, week: Math.floor((doyOf(dt.y, dt.mo, dt.d) - 1 + dowOf(dt.y, 1, 1)) / 7) + 1 };
}
/** 첫 일요일(또는 월요일) 전은 0주 (MySQL %U, Python %U·%W) */
function firstDayWeek(dt: DT, monday: boolean): number {
	const j = dowOf(dt.y, 1, 1);
	const first = 1 + ((monday ? 8 - j : 7 - j) % 7);
	const doy = doyOf(dt.y, dt.mo, dt.d);
	return doy < first ? 0 : Math.floor((doy - first) / 7) + 1;
}
/** MySQL 모드 1 (%u): 월요일 시작, 4일 이상 든 주가 1주, 0~53 */
function mysqlU1(dt: DT): number {
	const mon = (dowOf(dt.y, 1, 1) + 6) % 7;
	return Math.floor((doyOf(dt.y, dt.mo, dt.d) - 1 + mon) / 7) + (mon <= 3 ? 1 : 0);
}
/** MySQL 모드 2 (%V·%X): 일요일 시작, 1~53, 첫 일요일 전은 지난해 마지막 주 */
function mysqlV(dt: DT): { year: number; week: number } {
	const w = firstDayWeek(dt, false);
	if (w > 0) return { year: dt.y, week: w };
	return { year: dt.y - 1, week: firstDayWeek({ ...dt, y: dt.y - 1, mo: 12, d: 31 }, false) };
}
export function epochMillis(dt: DT): number {
	return Date.UTC(dt.y, dt.mo - 1, dt.d, dt.h, dt.mi, dt.s) - dt.offset * 60000 + Math.floor(dt.nanos / 1e6);
}

// ── 이름 ──

const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DOW_KO = ['일', '월', '화', '수', '목', '금', '토'];
const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
const pad = (n: number, w: number) => String(Math.abs(n)).padStart(w, '0');
const h12 = (h: number) => (h % 12 === 0 ? 12 : h % 12);
function offsetStr(min: number, style: 'hh' | 'hhmm' | 'hh:mm', zForZero: boolean): string {
	if (min === 0 && zForZero) return 'Z';
	const sign = min < 0 ? '-' : '+';
	const a = Math.abs(min);
	const hh = pad(Math.floor(a / 60), 2);
	const mm = pad(a % 60, 2);
	return style === 'hh' ? sign + hh + (a % 60 ? mm : '') : style === 'hhmm' ? sign + hh + mm : `${sign}${hh}:${mm}`;
}
function gmt(min: number, zeroSuffix: string, long = false): string {
	if (min === 0) return 'GMT' + zeroSuffix;
	const sign = min < 0 ? '-' : '+';
	const a = Math.abs(min);
	return long ? `GMT${sign}${pad(Math.floor(a / 60), 2)}:${pad(a % 60, 2)}` : `GMT${sign}${Math.floor(a / 60)}${a % 60 ? ':' + pad(a % 60, 2) : ''}`;
}

// ── 토큰 ──

/** 다른 언어로 옮길 때 쓰는 공통 이름 */
export type Canon =
	| 'year4' | 'year2' | 'month2' | 'month1' | 'monthShort' | 'monthLong' | 'day2' | 'day1' | 'doy3' | 'wdShort' | 'wdLong'
	| 'hour24_2' | 'hour24_1' | 'hour12_2' | 'hour12_1' | 'min2' | 'min1' | 'sec2' | 'sec1' | 'ms3' | 'us6' | 'ns9' | 'ampm'
	| 'offsetColon' | 'offsetNoColon' | 'isoYear' | 'isoWeek' | 'quarter' | 'dayOrdinal' | 'weekYearSun' | 'weekSun';

export type Tok = {
	src: string;
	kind: 'field' | 'literal' | 'unsupported' | 'error';
	label: string;
	canon?: Canon;
	/** 이 글자가 함정이면 */
	trap?: string;
	fmt?: (dt: DT, loc: Loc) => string;
};

const lit = (src: string, text = src): Tok => ({ src, kind: 'literal', label: '그대로', fmt: () => text });
const F = (src: string, label: string, fmt: Tok['fmt'], canon?: Canon, trap?: string): Tok => ({ src, kind: 'field', label, fmt, canon, trap });

const monthText = (dt: DT, loc: Loc, long: boolean) => (loc === 'ko' ? `${dt.mo}월` : long ? MONTH_EN[dt.mo - 1] : MONTH_EN[dt.mo - 1].slice(0, 3));
const dowText = (dt: DT, loc: Loc, long: boolean) => {
	const w = dowOf(dt.y, dt.mo, dt.d);
	return loc === 'ko' ? DOW_KO[w] + (long ? '요일' : '') : long ? DOW_EN[w] : DOW_EN[w].slice(0, 3);
};
const ampm = (dt: DT, loc: Loc) => (loc === 'ko' ? (dt.h < 12 ? '오전' : '오후') : dt.h < 12 ? 'AM' : 'PM');

// Java DateTimeFormatter·SimpleDateFormat 공통 글자
function javaLetter(c: string, n: number, sdf: boolean): Tok {
	const src = c.repeat(n);
	const num = (label: string, v: (dt: DT) => number, canon?: (n: number) => Canon | undefined, trap?: string) => F(src, label, (dt) => pad(v(dt), n), canon?.(n), trap);
	switch (c) {
		case 'G':
			return F(src, '연대 (AD)', (dt, loc) => (n === 4 ? (loc === 'ko' ? '서기' : 'Anno Domini') : loc === 'ko' ? 'AD' : 'AD'));
		case 'y':
		case 'u':
			if (c === 'u' && sdf) return F(src, '요일 번호 (1=월요일 … 7=일요일)', (dt) => pad(((dowOf(dt.y, dt.mo, dt.d) + 6) % 7) + 1, n), undefined, 'SimpleDateFormat 의 u 는 요일 번호입니다. DateTimeFormatter 의 u(연도)와 다릅니다.');
			return F(src, `연도${n === 2 ? ' 두 자리' : ''}${c === 'u' ? ' (proleptic, 기원전도 음수로)' : ''}`, (dt) => (n === 2 ? pad(dt.y % 100, 2) : pad(dt.y, n)), n === 2 ? 'year2' : 'year4');
		case 'Y':
			return F(src, `주 기준 연도 (week-based year)${n === 2 ? ' 두 자리' : ''}`, (dt) => { const w = sunWeek(dt).year; return n === 2 ? pad(w % 100, 2) : pad(w, n); }, n === 2 ? undefined : 'weekYearSun', '연말·연초에 다음·지난해가 나옵니다 (2024-12-29 → 2025). 보통의 연도는 yyyy 입니다.');
		case 'M':
		case 'L':
			if (n >= 4) return F(src, '월 이름', (dt, loc) => monthText(dt, loc, true), 'monthLong');
			if (n === 3) return F(src, '월 약칭', (dt, loc) => monthText(dt, loc, false), 'monthShort');
			return num('월', (dt) => dt.mo, (n) => (n === 2 ? 'month2' : 'month1'));
		case 'd':
			return num('일', (dt) => dt.d, (n) => (n === 2 ? 'day2' : 'day1'));
		case 'D':
			return num('그해의 몇 번째 날 (1~366)', (dt) => doyOf(dt.y, dt.mo, dt.d), (n) => (n === 3 ? 'doy3' : undefined), n <= 2 ? 'D 는 "그해의 몇 번째 날"입니다. 날짜(일)는 d 입니다.' : undefined);
		case 'E':
			return F(src, n >= 4 ? '요일 이름' : '요일 약칭', (dt, loc) => dowText(dt, loc, n >= 4), n >= 4 ? 'wdLong' : 'wdShort');
		case 'a':
			return F(src, '오전·오후', ampm, 'ampm');
		case 'H':
			return num('시 (0~23)', (dt) => dt.h, (n) => (n === 2 ? 'hour24_2' : 'hour24_1'));
		case 'k':
			return num('시 (1~24, 자정이 24)', (dt) => (dt.h === 0 ? 24 : dt.h));
		case 'h':
			return num('시 (1~12)', (dt) => h12(dt.h), (n) => (n === 2 ? 'hour12_2' : 'hour12_1'));
		case 'K':
			return num('시 (0~11)', (dt) => dt.h % 12);
		case 'm':
			return num('분', (dt) => dt.mi, (n) => (n === 2 ? 'min2' : 'min1'));
		case 's':
			return num('초', (dt) => dt.s, (n) => (n === 2 ? 'sec2' : 'sec1'));
		case 'S':
			if (sdf) return F(src, '밀리초 (0~999 를 숫자로)', (dt) => pad(Math.floor(dt.nanos / 1e6), n), n === 3 ? 'ms3' : undefined, n !== 3 ? `SimpleDateFormat 의 S 는 소수점 아래가 아니라 밀리초 숫자입니다. ${'S'.repeat(n)} 은 123ms 를 ${pad(123, n)} 로 씁니다. 마이크로초는 쓸 수 없습니다.` : undefined);
			return F(src, `초의 소수 ${n}자리 (자름)`, (dt) => pad(dt.nanos, 9).slice(0, n), n === 3 ? 'ms3' : n === 6 ? 'us6' : n === 9 ? 'ns9' : undefined);
		case 'n':
			return F(src, '나노초 (0~999999999 숫자)', (dt) => pad(dt.nanos, n), undefined, 'n 은 소수점 아래 자릿수가 아니라 나노초 숫자입니다 (500000). 소수 자리는 SSSSSSSSS.');
		case 'w':
			return num('그해의 몇 번째 주 (일요일 시작)', (dt) => sunWeek(dt).week, (n) => (n === 2 ? 'weekSun' : undefined));
		case 'Q':
		case 'q':
			return n <= 2 ? num('분기', (dt) => Math.ceil(dt.mo / 3), () => (n === 1 ? 'quarter' : undefined)) : { src, kind: 'unsupported', label: '분기 이름' };
		case 'X':
		case 'x':
			if (sdf && c === 'x') break;
			return F(src, `시간대 오프셋${c === 'X' ? ' (0 이면 Z)' : ''}`, (dt) => offsetStr(dt.offset, n === 1 ? 'hh' : n === 2 || n === 4 ? 'hhmm' : 'hh:mm', c === 'X'), n === 3 && c === 'X' ? 'offsetColon' : n === 2 && c === 'x' ? 'offsetNoColon' : undefined);
		case 'Z':
			if (n <= 3 || sdf) return F(src, '시간대 오프셋 (+0900)', (dt) => offsetStr(dt.offset, 'hhmm', false), sdf ? 'offsetNoColon' : undefined);
			if (n === 4) return F(src, '시간대 (GMT+09:00)', (dt) => gmt(dt.offset, '', true));
			return F(src, '시간대 오프셋 (+09:00, 0 이면 Z)', (dt) => offsetStr(dt.offset, 'hh:mm', true));
		case 'O':
			if (sdf) break;
			return F(src, '시간대 (GMT+9)', (dt) => gmt(dt.offset, '', n === 4));
		case 'V':
			if (sdf) break;
			return F(src, '시간대 ID', (dt) => dt.zone ?? offsetStr(dt.offset, 'hh:mm', true));
		case 'z':
		case 'v':
			return { src, kind: 'unsupported', label: '시간대 이름 (KST 등, JDK·로캘마다 다름)' };
		case 'e':
		case 'c':
			if (sdf) break;
			return n <= 2 ? num('요일 번호 (로캘 기준: 한국·미국은 일요일=1)', (dt) => dowOf(dt.y, dt.mo, dt.d) + 1) : F(src, n >= 4 ? '요일 이름' : '요일 약칭', (dt, loc) => dowText(dt, loc, n >= 4));
		case 'F':
		case 'W':
		case 'A':
		case 'N':
		case 'g':
		case 'B':
			return { src, kind: 'unsupported', label: '이 도구가 다루지 않는 글자' };
	}
	return { src, kind: 'error', label: `알 수 없는 글자 ${c}` };
}
const JAVA_MAX: Record<string, number> = { G: 5, y: 19, u: 19, Y: 19, M: 5, L: 5, d: 2, D: 3, E: 5, a: 1, H: 2, k: 2, h: 2, K: 2, m: 2, s: 2, S: 9, n: 19, w: 2, Q: 5, q: 5, X: 5, x: 5, Z: 5, O: 4, V: 2, e: 5, c: 5 };

function tokJava(p: string, sdf: boolean): Tok[] {
	const out: Tok[] = [];
	for (let i = 0; i < p.length; ) {
		const c = p[i];
		if (c === "'") {
			if (p[i + 1] === "'") {
				out.push(lit("''", "'"));
				i += 2;
				continue;
			}
			let j = i + 1;
			let text = '';
			while (j < p.length) {
				if (p[j] === "'" && p[j + 1] === "'") {
					text += "'";
					j += 2;
				} else if (p[j] === "'") break;
				else text += p[j++];
			}
			if (j >= p.length) out.push({ src: p.slice(i), kind: 'error', label: '닫히지 않은 따옴표' });
			else out.push(lit(p.slice(i, j + 1), text));
			i = j + 1;
			continue;
		}
		if (/[A-Za-z]/.test(c)) {
			let j = i;
			while (p[j] === c) j++;
			const n = j - i;
			const t = javaLetter(c, n, sdf);
			if (!sdf && t.kind !== 'error' && JAVA_MAX[c] && n > JAVA_MAX[c]) out.push({ src: c.repeat(n), kind: 'error', label: `${c} 는 ${JAVA_MAX[c]}개까지 (IllegalArgumentException)` });
			else if (sdf && /[nOVecQqx]/.test(c)) out.push({ src: c.repeat(n), kind: 'error', label: `SimpleDateFormat 에 없는 글자 ${c} (IllegalArgumentException)` });
			else out.push(t);
			i = j;
			continue;
		}
		if (!sdf && (c === '[' || c === ']')) {
			out.push({ src: c, kind: 'literal', label: '생략 가능 구간 (포맷할 때는 안의 내용을 씀)', fmt: () => '' });
			i++;
			continue;
		}
		if (!sdf && /[#{}]/.test(c)) {
			out.push({ src: c, kind: 'error', label: '예약된 글자 (따옴표로 감싸야 함)' });
			i++;
			continue;
		}
		out.push(lit(c));
		i++;
	}
	return out;
}

function tokPercent(p: string, d: 'mysql' | 'python'): Tok[] {
	const out: Tok[] = [];
	for (let i = 0; i < p.length; ) {
		if (p[i] !== '%' || i === p.length - 1) {
			let j = i;
			while (j < p.length && (p[j] !== '%' || j === p.length - 1)) j++;
			out.push(lit(p.slice(i, j)));
			i = j;
			continue;
		}
		let c = p[i + 1];
		let src = '%' + c;
		if (d === 'python' && c === ':' && p[i + 2] === 'z') {
			c = ':z';
			src = '%:z';
		}
		out.push(d === 'mysql' ? mysqlTok(c, src) : pyTok(c, src));
		i += src.length;
	}
	return out;
}
function mysqlTok(c: string, src: string): Tok {
	const w = (dt: DT) => dowOf(dt.y, dt.mo, dt.d);
	switch (c) {
		case 'Y': return F(src, '연도 네 자리', (dt) => pad(dt.y, 4), 'year4');
		case 'y': return F(src, '연도 두 자리', (dt) => pad(dt.y % 100, 2), 'year2');
		case 'm': return F(src, '월 (01~12)', (dt) => pad(dt.mo, 2), 'month2');
		case 'c': return F(src, '월 (1~12)', (dt) => String(dt.mo), 'month1');
		case 'M': return F(src, '월 이름 (January)', (dt) => MONTH_EN[dt.mo - 1], 'monthLong', 'MySQL 의 %M 은 월 이름입니다. 분은 %i 입니다.');
		case 'b': return F(src, '월 약칭 (Jan)', (dt) => MONTH_EN[dt.mo - 1].slice(0, 3), 'monthShort');
		case 'd': return F(src, '일 (01~31)', (dt) => pad(dt.d, 2), 'day2');
		case 'e': return F(src, '일 (1~31)', (dt) => String(dt.d), 'day1');
		case 'D': return F(src, '일 + 영어 서수 (1st)', (dt) => ordinal(dt.d), 'dayOrdinal');
		case 'j': return F(src, '그해의 몇 번째 날 (001~366)', (dt) => pad(doyOf(dt.y, dt.mo, dt.d), 3), 'doy3');
		case 'W': return F(src, '요일 이름 (Sunday)', (dt) => DOW_EN[w(dt)], 'wdLong');
		case 'a': return F(src, '요일 약칭 (Sun)', (dt) => DOW_EN[w(dt)].slice(0, 3), 'wdShort');
		case 'w': return F(src, '요일 번호 (0=일요일)', (dt) => String(w(dt)));
		case 'H': return F(src, '시 (00~23)', (dt) => pad(dt.h, 2), 'hour24_2');
		case 'k': return F(src, '시 (0~23)', (dt) => String(dt.h), 'hour24_1');
		case 'h': case 'I': return F(src, '시 (01~12)', (dt) => pad(h12(dt.h), 2), 'hour12_2');
		case 'l': return F(src, '시 (1~12)', (dt) => String(h12(dt.h)), 'hour12_1');
		case 'i': return F(src, '분 (00~59)', (dt) => pad(dt.mi, 2), 'min2');
		case 's': case 'S': return F(src, '초 (00~59)', (dt) => pad(dt.s, 2), 'sec2');
		case 'f': return F(src, '마이크로초 (000000~999999)', (dt) => pad(Math.floor(dt.nanos / 1000), 6), 'us6');
		case 'p': return F(src, 'AM·PM', (dt) => (dt.h < 12 ? 'AM' : 'PM'), 'ampm');
		case 'r': return F(src, '12시간 시각 (hh:mm:ss AM)', (dt) => `${pad(h12(dt.h), 2)}:${pad(dt.mi, 2)}:${pad(dt.s, 2)} ${dt.h < 12 ? 'AM' : 'PM'}`);
		case 'T': return F(src, '24시간 시각 (HH:mm:ss)', (dt) => `${pad(dt.h, 2)}:${pad(dt.mi, 2)}:${pad(dt.s, 2)}`);
		case 'U': return F(src, '주 (00~53, 일요일 시작, 첫 일요일 전은 0)', (dt) => pad(firstDayWeek(dt, false), 2));
		case 'u': return F(src, '주 (00~53, 월요일 시작, 4일 넘게 든 주가 1)', (dt) => pad(mysqlU1(dt), 2));
		case 'V': return F(src, '주 (01~53, 일요일 시작, %X 와 함께)', (dt) => pad(mysqlV(dt).week, 2));
		case 'X': return F(src, '%V 의 연도', (dt) => pad(mysqlV(dt).year, 4));
		case 'v': return F(src, 'ISO 주 (01~53, %x 와 함께)', (dt) => pad(isoWeek(dt).week, 2), 'isoWeek');
		case 'x': return F(src, 'ISO 주의 연도', (dt) => pad(isoWeek(dt).year, 4), 'isoYear');
		case '%': return lit(src, '%');
	}
	return { src, kind: 'literal', label: `알 수 없는 지정자라 ${c} 를 그대로 씀`, fmt: () => c };
}
function pyTok(c: string, src: string): Tok {
	const w = (dt: DT) => dowOf(dt.y, dt.mo, dt.d);
	switch (c) {
		case 'Y': return F(src, '연도 네 자리', (dt) => pad(dt.y, 4), 'year4');
		case 'y': return F(src, '연도 두 자리', (dt) => pad(dt.y % 100, 2), 'year2');
		case 'm': return F(src, '월 (01~12)', (dt) => pad(dt.mo, 2), 'month2');
		case 'b': return F(src, '월 약칭 (Jan, C 로캘)', (dt) => MONTH_EN[dt.mo - 1].slice(0, 3), 'monthShort');
		case 'B': return F(src, '월 이름 (January)', (dt) => MONTH_EN[dt.mo - 1], 'monthLong');
		case 'd': return F(src, '일 (01~31)', (dt) => pad(dt.d, 2), 'day2');
		case 'j': return F(src, '그해의 몇 번째 날 (001~366)', (dt) => pad(doyOf(dt.y, dt.mo, dt.d), 3), 'doy3');
		case 'a': return F(src, '요일 약칭 (Sun)', (dt) => DOW_EN[w(dt)].slice(0, 3), 'wdShort');
		case 'A': return F(src, '요일 이름 (Sunday)', (dt) => DOW_EN[w(dt)], 'wdLong');
		case 'w': return F(src, '요일 번호 (0=일요일)', (dt) => String(w(dt)));
		case 'u': return F(src, 'ISO 요일 (1=월요일)', (dt) => String(((w(dt) + 6) % 7) + 1));
		case 'H': return F(src, '시 (00~23)', (dt) => pad(dt.h, 2), 'hour24_2');
		case 'I': return F(src, '시 (01~12)', (dt) => pad(h12(dt.h), 2), 'hour12_2');
		case 'M': return F(src, '분 (00~59)', (dt) => pad(dt.mi, 2), 'min2');
		case 'S': return F(src, '초 (00~59)', (dt) => pad(dt.s, 2), 'sec2');
		case 'f': return F(src, '마이크로초 (000000~999999)', (dt) => pad(Math.floor(dt.nanos / 1000), 6), 'us6');
		case 'p': return F(src, 'AM·PM (C 로캘)', (dt) => (dt.h < 12 ? 'AM' : 'PM'), 'ampm');
		case 'z': return F(src, '시간대 오프셋 (+0900)', (dt) => offsetStr(dt.offset, 'hhmm', false), 'offsetNoColon');
		case ':z': return F(src, '시간대 오프셋 (+09:00, Python 3.12+)', (dt) => offsetStr(dt.offset, 'hh:mm', false), 'offsetColon');
		case 'U': return F(src, '주 (00~53, 일요일 시작, 첫 일요일 전은 0)', (dt) => pad(firstDayWeek(dt, false), 2));
		case 'W': return F(src, '주 (00~53, 월요일 시작, 첫 월요일 전은 0)', (dt) => pad(firstDayWeek(dt, true), 2));
		case 'G': return F(src, 'ISO 주의 연도', (dt) => pad(isoWeek(dt).year, 4), 'isoYear');
		case 'V': return F(src, 'ISO 주 (01~53)', (dt) => pad(isoWeek(dt).week, 2), 'isoWeek');
		case '%': return lit(src, '%');
		case 'Z': case 'c': case 'x': case 'X': return { src, kind: 'unsupported', label: '로캘·시간대 이름에 따라 다름' };
	}
	return { src, kind: 'error', label: `알 수 없는 지정자 %${c} (플랫폼마다 다름)` };
}

// PostgreSQL to_char: 긴 것부터
const PG_KEYS = ['TZH:TZM', 'HH24', 'HH12', 'HH', 'MI', 'SS', 'MS', 'US', 'FF1', 'FF2', 'FF3', 'FF4', 'FF5', 'FF6', 'A.M.', 'a.m.', 'P.M.', 'p.m.', 'AM', 'am', 'PM', 'pm', 'Y,YYY', 'YYYY', 'yyyy', 'YYY', 'YY', 'Y', 'IYYY', 'IYY', 'IY', 'I', 'MONTH', 'Month', 'month', 'MON', 'Mon', 'mon', 'MM', 'DAY', 'Day', 'day', 'DY', 'Dy', 'dy', 'DDD', 'IDDD', 'DD', 'D', 'ID', 'W', 'WW', 'IW', 'CC', 'J', 'Q', 'RM', 'rm', 'TZH', 'TZM', 'TZ', 'tz', 'OF', 'SSSSS', 'SSSS'].sort((a, b) => b.length - a.length);
function tokPg(p: string): Tok[] {
	const out: Tok[] = [];
	for (let i = 0; i < p.length; ) {
		if (p[i] === '"') {
			const j = p.indexOf('"', i + 1);
			const e = j < 0 ? p.length : j + 1;
			out.push(lit(p.slice(i, e), p.slice(i + 1, j < 0 ? p.length : j).replace(/\\"/g, '"')));
			i = e;
			continue;
		}
		if (p[i] === '\\' && i + 1 < p.length) {
			out.push(lit(p.slice(i, i + 2), p[i + 1]));
			i += 2;
			continue;
		}
		let fm = false;
		let j = i;
		if (/^FM/i.test(p.slice(j))) {
			fm = true;
			j += 2;
		}
		const key = PG_KEYS.find((k) => p.startsWith(k, j));
		if (!key) {
			if (fm) {
				out.push({ src: p.slice(i, j), kind: 'literal', label: 'FM (뒤에 맞는 글자가 없음)', fmt: () => '' });
				i = j;
				continue;
			}
			out.push(lit(p[i]));
			i++;
			continue;
		}
		let end = j + key.length;
		let th: '' | 'TH' | 'th' = '';
		if (/^TH/.test(p.slice(end))) th = 'TH';
		else if (/^th/.test(p.slice(end))) th = 'th';
		if (th) end += 2;
		const t = pgTok(key, fm);
		const src = p.slice(i, end);
		if (th && t.fmt) {
			const f = t.fmt;
			out.push({ ...t, src, label: t.label + ' + 서수 접미사', fmt: (dt, l) => { const v = f(dt, l); const n = parseInt(v, 10); const sfx = ordinal(n).replace(/^\d+/, ''); return v + (th === 'TH' ? sfx.toUpperCase() : sfx); }, canon: key === 'DD' && fm && th === 'th' ? 'dayOrdinal' : undefined });
		} else out.push({ ...t, src });
		i = end;
	}
	return out;
}
function pgTok(k: string, fm: boolean): Tok {
	const n = (label: string, v: (dt: DT) => number, w: number, canon?: [Canon | undefined, Canon | undefined], trap?: string) => F(k, label + (fm ? ' (FM: 앞 0 없음)' : ''), (dt) => (fm ? String(v(dt)) : pad(v(dt), w)), canon ? (fm ? canon[1] : canon[0]) : undefined, trap);
	const name = (s: string, casing: string, width: number) => {
		const v = casing === casing.toUpperCase() ? s.toUpperCase() : casing === casing.toLowerCase() ? s.toLowerCase() : s;
		return fm ? v : v.padEnd(width, ' ');
	};
	const w = (dt: DT) => dowOf(dt.y, dt.mo, dt.d);
	switch (k) {
		case 'YYYY': case 'yyyy': return n('연도 네 자리', (dt) => dt.y, 4, ['year4', 'year4']);
		case 'Y,YYY': return F(k, '연도 (쉼표)', (dt) => `${Math.floor(dt.y / 1000)},${pad(dt.y % 1000, 3)}`);
		case 'YYY': return n('연도 끝 세 자리', (dt) => dt.y % 1000, 3);
		case 'YY': return n('연도 끝 두 자리', (dt) => dt.y % 100, 2, ['year2', undefined]);
		case 'Y': return n('연도 끝 한 자리', (dt) => dt.y % 10, 1);
		case 'IYYY': return n('ISO 주의 연도', (dt) => isoWeek(dt).year, 4, ['isoYear', 'isoYear']);
		case 'IYY': case 'IY': case 'I': return n('ISO 주의 연도 끝자리', (dt) => isoWeek(dt).year % 10 ** (k.length), k.length);
		case 'MM': return n('월 (01~12)', (dt) => dt.mo, 2, ['month2', 'month1']);
		case 'MONTH': case 'Month': case 'month': return F(k, `월 이름${fm ? '' : ' (9칸으로 공백을 채움)'}`, (dt) => name(MONTH_EN[dt.mo - 1], k, 9), fm ? 'monthLong' : undefined, fm ? undefined : 'Month·Day 는 9칸에 맞춰 뒤에 공백을 붙입니다. FMMonth 로 쓰세요.');
		case 'MON': case 'Mon': case 'mon': return F(k, '월 약칭', (dt) => name(MONTH_EN[dt.mo - 1].slice(0, 3), k, 3), k === 'Mon' ? 'monthShort' : undefined);
		case 'DAY': case 'Day': case 'day': return F(k, `요일 이름${fm ? '' : ' (9칸으로 공백을 채움)'}`, (dt) => name(DOW_EN[w(dt)], k, 9), fm ? 'wdLong' : undefined, fm ? undefined : 'Month·Day 는 9칸에 맞춰 뒤에 공백을 붙입니다. FMDay 로 쓰세요.');
		case 'DY': case 'Dy': case 'dy': return F(k, '요일 약칭', (dt) => name(DOW_EN[w(dt)].slice(0, 3), k, 3), k === 'Dy' ? 'wdShort' : undefined);
		case 'DDD': return n('그해의 몇 번째 날', (dt) => doyOf(dt.y, dt.mo, dt.d), 3, ['doy3', undefined]);
		case 'IDDD': return n('ISO 주 연도의 몇 번째 날', (dt) => (isoWeek(dt).week - 1) * 7 + ((w(dt) + 6) % 7) + 1, 3);
		case 'DD': return n('일 (01~31)', (dt) => dt.d, 2, ['day2', 'day1']);
		case 'D': return n('요일 번호 (1=일요일)', (dt) => w(dt) + 1, 1, undefined, 'PostgreSQL 의 D 는 요일 번호입니다. 날짜(일)는 DD 입니다.');
		case 'ID': return n('ISO 요일 (1=월요일)', (dt) => ((w(dt) + 6) % 7) + 1, 1);
		case 'W': return n('그달의 몇 번째 주 (1일부터 7일씩)', (dt) => Math.floor((dt.d - 1) / 7) + 1, 1);
		case 'WW': return n('그해의 몇 번째 주 (1월 1일부터 7일씩)', (dt) => Math.floor((doyOf(dt.y, dt.mo, dt.d) - 1) / 7) + 1, 2, undefined, 'WW 는 1월 1일부터 7일씩 센 주입니다. ISO 주는 IW.');
		case 'IW': return n('ISO 주 (01~53)', (dt) => isoWeek(dt).week, 2, ['isoWeek', undefined]);
		case 'HH': return n('시 (01~12)', (dt) => h12(dt.h), 2, ['hour12_2', 'hour12_1'], 'PostgreSQL 의 HH 는 12시간제(HH12)입니다. 24시간은 HH24.');
		case 'HH12': return n('시 (01~12)', (dt) => h12(dt.h), 2, ['hour12_2', 'hour12_1']);
		case 'HH24': return n('시 (00~23)', (dt) => dt.h, 2, ['hour24_2', 'hour24_1']);
		case 'MI': return n('분', (dt) => dt.mi, 2, ['min2', 'min1']);
		case 'SS': return n('초', (dt) => dt.s, 2, ['sec2', 'sec1']);
		case 'FF1': case 'FF2': case 'FF3': case 'FF4': case 'FF5': case 'FF6': {
			const n = +k[2];
			return F(k, `초의 소수 ${n}자리`, (dt) => pad(Math.floor(dt.nanos / 1e3), 6).slice(0, n), n === 3 ? 'ms3' : n === 6 ? 'us6' : undefined);
		}
		case 'TZH:TZM': return F(k, '시간대 오프셋 (+09:00)', (dt) => offsetStr(dt.offset, 'hh:mm', false), 'offsetColon');
		case 'MS': return F(k, '밀리초 (000~999)', (dt) => pad(Math.floor(dt.nanos / 1e6), 3), 'ms3');
		case 'US': return F(k, '마이크로초 (000000~999999)', (dt) => pad(Math.floor(dt.nanos / 1e3), 6), 'us6');
		case 'SSSS': case 'SSSSS': return F(k, '자정부터 몇 초', (dt) => String(dt.h * 3600 + dt.mi * 60 + dt.s));
		case 'AM': case 'PM': return F(k, 'AM·PM', (dt) => (dt.h < 12 ? 'AM' : 'PM'), 'ampm');
		case 'am': case 'pm': return F(k, 'am·pm', (dt) => (dt.h < 12 ? 'am' : 'pm'));
		case 'A.M.': case 'P.M.': return F(k, 'A.M.·P.M.', (dt) => (dt.h < 12 ? 'A.M.' : 'P.M.'));
		case 'a.m.': case 'p.m.': return F(k, 'a.m.·p.m.', (dt) => (dt.h < 12 ? 'a.m.' : 'p.m.'));
		case 'Q': return F(k, '분기', (dt) => String(Math.ceil(dt.mo / 3)), 'quarter');
		case 'CC': return n('세기', (dt) => Math.floor((dt.y - 1) / 100) + 1, 2);
		case 'J': return F(k, '율리우스일', (dt) => String(Math.floor(Date.UTC(dt.y, dt.mo - 1, dt.d) / 864e5) + 2440588));
		case 'TZH': return F(k, '시간대 시 (+09)', (dt) => offsetStr(dt.offset, 'hh:mm', false).slice(0, 3));
		case 'TZM': return F(k, '시간대 분 (00)', (dt) => pad(Math.abs(dt.offset) % 60, 2));
		case 'OF': return F(k, '시간대 오프셋 (+09)', (dt) => offsetStr(dt.offset, 'hh:mm', false).replace(/:00$/, ''));
		case 'TZ': case 'tz': return { src: k, kind: 'unsupported', label: '시간대 약어 (세션 TimeZone 에 따라 KST·UTC)' };
		case 'RM': case 'rm': return F(k, '로마 숫자 월', (dt) => { const r = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][dt.mo - 1]; return (k === 'rm' ? r.toLowerCase() : r).padEnd(fm ? 0 : 4); });
	}
	return { src: k, kind: 'unsupported', label: '이 도구가 다루지 않는 글자' };
}

// dayjs: REGEX_FORMAT 과 같은 방식. 목록에 없는 토큰(Y, YYY 등)은 오프셋(+0900)이 된다
function tokDayjs(p: string): Tok[] {
	const out: Tok[] = [];
	const re = /\[([^\]]+)]|Y{1,4}|M{1,4}|D{1,2}|d{1,4}|H{1,2}|h{1,2}|a|A|m{1,2}|s{1,2}|Z{1,2}|SSS/g;
	let last = 0;
	for (const m of p.matchAll(re)) {
		if (m.index! > last) out.push(lit(p.slice(last, m.index)));
		last = m.index! + m[0].length;
		if (m[1] !== undefined) {
			out.push(lit(m[0], m[1]));
			continue;
		}
		const k = m[0];
		const w = (dt: DT) => dowOf(dt.y, dt.mo, dt.d);
		const t: Tok | undefined = {
			YY: F(k, '연도 두 자리', (dt) => pad(dt.y % 100, 2), 'year2'),
			YYYY: F(k, '연도 네 자리', (dt) => pad(dt.y, 4), 'year4'),
			M: F(k, '월 (1~12)', (dt) => String(dt.mo), 'month1'),
			MM: F(k, '월 (01~12)', (dt) => pad(dt.mo, 2), 'month2'),
			MMM: F(k, '월 약칭', (dt) => MONTH_EN[dt.mo - 1].slice(0, 3), 'monthShort'),
			MMMM: F(k, '월 이름', (dt) => MONTH_EN[dt.mo - 1], 'monthLong'),
			D: F(k, '일 (1~31)', (dt) => String(dt.d), 'day1'),
			DD: F(k, '일 (01~31)', (dt) => pad(dt.d, 2), 'day2'),
			d: F(k, '요일 번호 (0=일요일)', (dt) => String(w(dt))),
			dd: F(k, '요일 두 글자 (Su)', (dt) => DOW_EN[w(dt)].slice(0, 2), undefined, 'dayjs·moment 의 dd 는 요일(Su, Mo)입니다. 날짜(일)는 DD 입니다.'),
			ddd: F(k, '요일 약칭', (dt) => DOW_EN[w(dt)].slice(0, 3), 'wdShort'),
			dddd: F(k, '요일 이름', (dt) => DOW_EN[w(dt)], 'wdLong'),
			H: F(k, '시 (0~23)', (dt) => String(dt.h), 'hour24_1'),
			HH: F(k, '시 (00~23)', (dt) => pad(dt.h, 2), 'hour24_2'),
			h: F(k, '시 (1~12)', (dt) => String(h12(dt.h)), 'hour12_1'),
			hh: F(k, '시 (01~12)', (dt) => pad(h12(dt.h), 2), 'hour12_2'),
			a: F(k, 'am·pm', (dt) => (dt.h < 12 ? 'am' : 'pm')),
			A: F(k, 'AM·PM', (dt) => (dt.h < 12 ? 'AM' : 'PM'), 'ampm'),
			m: F(k, '분 (0~59)', (dt) => String(dt.mi), 'min1'),
			mm: F(k, '분 (00~59)', (dt) => pad(dt.mi, 2), 'min2'),
			s: F(k, '초 (0~59)', (dt) => String(dt.s), 'sec1'),
			ss: F(k, '초 (00~59)', (dt) => pad(dt.s, 2), 'sec2'),
			SSS: F(k, '밀리초', (dt) => pad(Math.floor(dt.nanos / 1e6), 3), 'ms3'),
			Z: F(k, '시간대 오프셋 (+09:00)', (dt) => offsetStr(dt.offset, 'hh:mm', false), 'offsetColon'),
			ZZ: F(k, '시간대 오프셋 (+0900)', (dt) => offsetStr(dt.offset, 'hhmm', false), 'offsetNoColon')
		}[k];
		out.push(t ?? F(k, '목록에 없는 토큰 → 시간대 오프셋(+0900)이 들어감', (dt) => offsetStr(dt.offset, 'hhmm', false), undefined, `dayjs 에는 ${k} 토큰이 없어 엉뚱하게 시간대 오프셋이 찍힙니다.`));
	}
	if (last < p.length) out.push(lit(p.slice(last)));
	return out;
}

// date-fns 4: 같은 글자 묶음, 'o' 서수, '…' 글자 그대로. YYYY·YY·D·DD 는 옵션 없이 쓰면 RangeError
function tokDatefns(p: string): Tok[] {
	const out: Tok[] = [];
	for (let i = 0; i < p.length; ) {
		const c = p[i];
		if (c === "'") {
			if (p[i + 1] === "'") {
				out.push(lit("''", "'"));
				i += 2;
				continue;
			}
			const j = p.indexOf("'", i + 1);
			const e = j < 0 ? p.length : j + 1;
			out.push(lit(p.slice(i, e), p.slice(i + 1, j < 0 ? p.length : j).replace(/''/g, "'")));
			i = e;
			continue;
		}
		if (!/[A-Za-z]/.test(c)) {
			out.push(lit(c));
			i++;
			continue;
		}
		let j = i;
		while (p[j] === c) j++;
		const n = j - i;
		// 숫자 토큰 뒤의 o 는 서수 (1st)
		const ord = p[j] === 'o' && 'yYRuQqMLwIdDeciHhKkms'.includes(c);
		if (ord) j++;
		out.push(dfTok(c, n, ord, p.slice(i, j)));
		i = j;
	}
	return out;
}
function dfTok(c: string, n: number, ord: boolean, src: string): Tok {
	const w = (dt: DT) => dowOf(dt.y, dt.mo, dt.d);
	const num = (label: string, v: (dt: DT) => number, canon?: Canon, trap?: string) => F(src, label + (ord ? ' (서수)' : ''), (dt) => (ord ? ordinal(v(dt)) : pad(v(dt), n)), canon, trap);
	if ((c === 'Y' && (n === 2 || n === 4)) || (c === 'D' && n <= 2)) return { src, kind: 'error', label: c === 'Y' ? 'RangeError: 연도는 yyyy (YYYY 는 주 기준 연도, useAdditionalWeekYearTokens 옵션이 있어야 씀)' : 'RangeError: 날짜는 dd (D·DD 는 그해의 몇 번째 날, useAdditionalDayOfYearTokens 옵션이 있어야 씀)', trap: c === 'Y' ? 'date-fns 는 YYYY 를 그냥 쓰면 오류를 냅니다. 연도는 yyyy.' : 'date-fns 는 DD 를 그냥 쓰면 오류를 냅니다. 날짜는 dd.' };
	switch (c) {
		case 'y': return ord ? num('연도', (dt) => dt.y) : F(src, `연도${n === 2 ? ' 두 자리' : ''}`, (dt) => (n === 2 ? pad(dt.y % 100, 2) : pad(dt.y, n)), n === 2 ? 'year2' : n === 4 ? 'year4' : undefined);
		case 'Y': return F(src, '주 기준 연도 (일요일 시작)', (dt) => pad(sunWeek(dt).year, n), undefined, '연말·연초에 다음·지난해가 나옵니다. 연도는 yyyy.');
		case 'R': return F(src, 'ISO 주의 연도', (dt) => pad(isoWeek(dt).year, n), n === 4 ? 'isoYear' : undefined);
		case 'Q': case 'q': return n <= 2 ? num('분기', (dt) => Math.ceil(dt.mo / 3), n === 1 && !ord ? 'quarter' : undefined) : { src, kind: 'unsupported', label: '분기 이름' };
		case 'M': case 'L': return n >= 4 ? F(src, '월 이름', (dt) => MONTH_EN[dt.mo - 1], 'monthLong') : n === 3 ? F(src, '월 약칭', (dt) => MONTH_EN[dt.mo - 1].slice(0, 3), 'monthShort') : num('월', (dt) => dt.mo, ord ? undefined : n === 2 ? 'month2' : 'month1');
		case 'w': return num('주 (일요일 시작, en-US)', (dt) => sunWeek(dt).week, n === 2 && !ord ? 'weekSun' : undefined);
		case 'I': return num('ISO 주', (dt) => isoWeek(dt).week, n === 2 && !ord ? 'isoWeek' : undefined);
		case 'd': return num('일', (dt) => dt.d, ord ? 'dayOrdinal' : n === 2 ? 'day2' : 'day1');
		case 'D': return num('그해의 몇 번째 날', (dt) => doyOf(dt.y, dt.mo, dt.d), n === 3 ? 'doy3' : undefined);
		case 'E': return F(src, n >= 4 ? '요일 이름' : '요일 약칭', (dt) => (n >= 4 ? DOW_EN[w(dt)] : DOW_EN[w(dt)].slice(0, 3)), n >= 4 ? 'wdLong' : 'wdShort');
		case 'i': return n <= 2 ? num('ISO 요일 (1=월요일)', (dt) => ((w(dt) + 6) % 7) + 1) : { src, kind: 'unsupported', label: '요일 이름' };
		case 'e': case 'c': return n <= 2 ? num('요일 번호 (로캘, en-US 는 일요일=1)', (dt) => w(dt) + 1) : { src, kind: 'unsupported', label: '요일 이름' };
		case 'a': return F(src, n === 3 ? 'am·pm' : n === 5 ? 'a·p' : 'AM·PM', (dt) => (n === 3 ? (dt.h < 12 ? 'am' : 'pm') : n === 5 ? (dt.h < 12 ? 'a' : 'p') : dt.h < 12 ? 'AM' : 'PM'), n <= 2 ? 'ampm' : undefined);
		case 'h': return num('시 (1~12)', (dt) => h12(dt.h), n === 2 ? 'hour12_2' : 'hour12_1');
		case 'H': return num('시 (0~23)', (dt) => dt.h, n === 2 ? 'hour24_2' : 'hour24_1');
		case 'K': return num('시 (0~11)', (dt) => dt.h % 12);
		case 'k': return num('시 (1~24)', (dt) => (dt.h === 0 ? 24 : dt.h));
		case 'm': return num('분', (dt) => dt.mi, n === 2 ? 'min2' : 'min1');
		case 's': return num('초', (dt) => dt.s, n === 2 ? 'sec2' : 'sec1');
		case 'S': return F(src, `초의 소수 ${n}자리 (JS 는 밀리초까지라 뒤는 0)`, (dt) => (pad(Math.floor(dt.nanos / 1e6), 3) + '0'.repeat(Math.max(0, n - 3))).slice(0, n), n === 3 ? 'ms3' : undefined);
		case 'X': case 'x': return F(src, `시간대 오프셋${c === 'X' ? ' (0 이면 Z)' : ''}`, (dt) => offsetStr(dt.offset, n === 1 ? 'hh' : n === 2 || n === 4 ? 'hhmm' : 'hh:mm', c === 'X'), n === 3 && c === 'X' ? 'offsetColon' : n === 2 && c === 'x' ? 'offsetNoColon' : undefined);
		case 'O': case 'z': return F(src, '시간대 (GMT+9)', (dt) => gmt(dt.offset, '+0', n >= 4));
		case 't': return F(src, 'Unix 초', (dt) => String(Math.floor(epochMillis(dt) / 1000)));
		case 'T': return F(src, 'Unix 밀리초', (dt) => String(epochMillis(dt)));
		case 'G': case 'u': case 'b': case 'B': case 'P': case 'p': return { src, kind: 'unsupported', label: '이 도구가 다루지 않는 글자' };
	}
	return { src, kind: 'error', label: `RangeError: 따옴표 없는 영문자 ${c}` };
}

export function tokenize(d: Dialect, p: string): Tok[] {
	switch (d) {
		case 'java': return tokJava(p, false);
		case 'sdf': return tokJava(p, true);
		case 'mysql': return tokPercent(p, 'mysql');
		case 'python': return tokPercent(p, 'python');
		case 'pg': return tokPg(p);
		case 'dayjs': return tokDayjs(p);
		case 'datefns': return tokDatefns(p);
	}
}

/** 포맷 결과. 오류 토큰이 있으면 그 구현도 예외를 낸다 */
export function format(d: Dialect, p: string, dt: DT, loc: Loc = 'ko'): { text?: string; error?: string } {
	const toks = tokenize(d, p);
	const err = toks.find((t) => t.kind === 'error');
	if (err) return { error: `${err.src}: ${err.label}` };
	const l: Loc = d === 'java' || d === 'sdf' ? loc : 'en';
	return { text: toks.map((t) => (t.fmt ? t.fmt(dt, l) : `‹${t.src}›`)).join('') };
}

// ── 함정 ──

export type Warn = { level: 'error' | 'warning' | 'info'; src: string; msg: string };
export function lint(d: Dialect, p: string): Warn[] {
	const toks = tokenize(d, p);
	const out: Warn[] = [];
	for (const t of toks) {
		if (t.kind === 'error') out.push({ level: 'error', src: t.src, msg: t.label });
		else if (t.trap) out.push({ level: 'warning', src: t.src, msg: t.trap });
	}
	const fields = toks.filter((t) => t.kind === 'field');
	const has = (re: RegExp) => fields.some((t) => re.test(t.src));
	const idx = (re: RegExp) => fields.findIndex((t) => re.test(t.src));
	// 날짜 자리의 분, 시각 자리의 월
	const minRe = d === 'mysql' ? /^%i$/ : d === 'python' ? /^%M$/ : d === 'pg' ? /^(FM)?MI$/ : /^m{1,2}$/;
	const monRe = d === 'mysql' ? /^%[mc]$/ : d === 'python' ? /^%m$/ : d === 'pg' ? /^(FM)?MM$/ : /^M{1,2}$/;
	const yearRe = d === 'mysql' || d === 'python' ? /^%[Yy]$/ : d === 'pg' ? /^(FM)?Y{2,4}$/ : /^[yuY]+$/;
	const hourRe = d === 'mysql' ? /^%[HkhIl]$/ : d === 'python' ? /^%[HI]$/ : d === 'pg' ? /^(FM)?HH(12|24)?$/ : /^[HhKk]{1,2}$/;
	const iMin = idx(minRe);
	const iYear = idx(yearRe);
	const iHour = idx(hourRe);
	if (iMin >= 0 && !has(monRe) && iYear >= 0 && (iHour < 0 || iMin < iHour)) out.push({ level: 'warning', src: fields[iMin].src, msg: `${fields[iMin].src} 는 분입니다. 연도 바로 뒤라 월을 쓰려던 것 같습니다 → ${d === 'mysql' ? '%m' : d === 'python' ? '%m' : d === 'pg' ? 'MM' : 'MM'}` });
	const iMon = iHour >= 0 ? fields.findIndex((t, k) => k > iHour && monRe.test(t.src)) : -1;
	if (iMon >= 0 && !fields.some((t, k) => k > iHour && minRe.test(t.src))) out.push({ level: 'warning', src: fields[iMon].src, msg: `${fields[iMon].src} 는 월입니다. 시 뒤라 분을 쓰려던 것 같습니다 → ${d === 'mysql' ? '%i' : d === 'python' ? '%M' : d === 'pg' ? 'MI' : 'mm'}` });
	if (d === 'mysql' && has(/^%M$/) && iHour >= 0 && idx(/^%M$/) > iHour) out.push({ level: 'warning', src: '%M', msg: 'MySQL 의 %M 은 월 이름(January)입니다. 분은 %i 입니다.' });
	// 12시간제인데 오전·오후 없음
	const h12Re = d === 'mysql' ? /^%[hIl]$/ : d === 'python' ? /^%I$/ : d === 'pg' ? /^(FM)?HH(12)?$/ : /^[hK]{1,2}$/;
	const apRe = d === 'mysql' || d === 'python' ? /^%p$/ : d === 'pg' ? /^([AP]\.?M\.?|[ap]\.?m\.?)$/ : d === 'dayjs' ? /^[aA]$/ : /^a+$/;
	if (has(h12Re) && !has(apRe) && !(d === 'mysql' && has(/^%r$/))) {
		const s = fields[idx(h12Re)].src;
		if (!(d === 'pg' && s === 'HH')) out.push({ level: 'warning', src: s, msg: `${s} 는 12시간제인데 오전·오후 표시가 없어 13시와 1시가 같게 나옵니다. 24시간은 ${d === 'mysql' ? '%H' : d === 'python' ? '%H' : d === 'pg' ? 'HH24' : 'HH'}.` });
	}
	// 주 기준 연도와 월·일을 섞음
	const wyRe = d === 'mysql' ? /^%[xX]$/ : d === 'python' ? /^%G$/ : d === 'pg' ? /^(FM)?IYYY$/ : d === 'datefns' ? /^[YR]+$/ : /^Y+$/;
	if (has(wyRe) && has(monRe) && !out.some((w) => w.src === fields[idx(wyRe)].src)) out.push({ level: 'warning', src: fields[idx(wyRe)].src, msg: `${fields[idx(wyRe)].src} 는 주 기준 연도라 월·일과 함께 쓰면 연말·연초에 틀립니다 (2024-12-30 → 2025-12-30). 월·일과는 ${d === 'mysql' || d === 'python' ? '%Y' : d === 'pg' ? 'YYYY' : 'yyyy'} 를 쓰세요.` });
	if (d === 'pg' && has(/^IW$/) && has(/^YYYY$/)) out.push({ level: 'warning', src: 'IW', msg: 'ISO 주(IW)는 ISO 연도(IYYY)와 짝입니다. YYYY 와 쓰면 연초·연말에 어긋납니다.' });
	if (d === 'python' && has(/^%V$/) && has(/^%Y$/)) out.push({ level: 'warning', src: '%V', msg: '%V(ISO 주)는 %G(ISO 연도)와 짝입니다.' });
	if (d === 'java' && has(/^y+$/) && /'T'/.test(p) && has(/^Z{1,3}$/)) out.push({ level: 'info', src: 'Z', msg: 'Z 는 +0900 (콜론 없음)입니다. ISO-8601 형식(+09:00)은 XXX 입니다.' });
	if (d === 'java' && has(/^y{3,}$/)) out.push({ level: 'info', src: 'yyyy', msg: 'DateTimeFormatter 로 엄격하게(ResolverStyle.STRICT) 파싱하려면 yyyy 대신 uuuu 를 쓰세요. yyyy 는 연대(G)가 있어야 맞춰집니다.' });
	if (d === 'dayjs' && /\b(Do|DDD|w|ww|X|x|Q)\b/.test(p.replace(/\[[^\]]*]/g, ''))) out.push({ level: 'info', src: p, msg: 'Do·DDD·w·X·x·Q 같은 토큰은 dayjs 플러그인(advancedFormat·dayOfYear·weekOfYear)이 있어야 동작하고, 없으면 글자 그대로 나옵니다.' });
	if (d === 'sdf') out.push({ level: 'info', src: '', msg: 'SimpleDateFormat 은 스레드에 안전하지 않습니다. 여러 스레드에서 쓰려면 DateTimeFormatter 를 쓰세요.' });
	return out;
}

// ── 다른 언어로 ──

const SPELL: Record<Canon, Partial<Record<Dialect, string>>> = {
	year4: { java: 'yyyy', sdf: 'yyyy', mysql: '%Y', pg: 'YYYY', python: '%Y', dayjs: 'YYYY', datefns: 'yyyy' },
	year2: { java: 'yy', sdf: 'yy', mysql: '%y', pg: 'YY', python: '%y', dayjs: 'YY', datefns: 'yy' },
	month2: { java: 'MM', sdf: 'MM', mysql: '%m', pg: 'MM', python: '%m', dayjs: 'MM', datefns: 'MM' },
	month1: { java: 'M', sdf: 'M', mysql: '%c', pg: 'FMMM', dayjs: 'M', datefns: 'M' },
	monthShort: { java: 'MMM', sdf: 'MMM', mysql: '%b', pg: 'Mon', python: '%b', dayjs: 'MMM', datefns: 'MMM' },
	monthLong: { java: 'MMMM', sdf: 'MMMM', mysql: '%M', pg: 'FMMonth', python: '%B', dayjs: 'MMMM', datefns: 'MMMM' },
	day2: { java: 'dd', sdf: 'dd', mysql: '%d', pg: 'DD', python: '%d', dayjs: 'DD', datefns: 'dd' },
	day1: { java: 'd', sdf: 'd', mysql: '%e', pg: 'FMDD', dayjs: 'D', datefns: 'd' },
	doy3: { java: 'DDD', sdf: 'DDD', mysql: '%j', pg: 'DDD', python: '%j', datefns: 'DDD' },
	wdShort: { java: 'EEE', sdf: 'EEE', mysql: '%a', pg: 'Dy', python: '%a', dayjs: 'ddd', datefns: 'EEE' },
	wdLong: { java: 'EEEE', sdf: 'EEEE', mysql: '%W', pg: 'FMDay', python: '%A', dayjs: 'dddd', datefns: 'EEEE' },
	hour24_2: { java: 'HH', sdf: 'HH', mysql: '%H', pg: 'HH24', python: '%H', dayjs: 'HH', datefns: 'HH' },
	hour24_1: { java: 'H', sdf: 'H', mysql: '%k', pg: 'FMHH24', dayjs: 'H', datefns: 'H' },
	hour12_2: { java: 'hh', sdf: 'hh', mysql: '%h', pg: 'HH12', python: '%I', dayjs: 'hh', datefns: 'hh' },
	hour12_1: { java: 'h', sdf: 'h', mysql: '%l', pg: 'FMHH12', dayjs: 'h', datefns: 'h' },
	min2: { java: 'mm', sdf: 'mm', mysql: '%i', pg: 'MI', python: '%M', dayjs: 'mm', datefns: 'mm' },
	min1: { java: 'm', sdf: 'm', pg: 'FMMI', dayjs: 'm', datefns: 'm' },
	sec2: { java: 'ss', sdf: 'ss', mysql: '%s', pg: 'SS', python: '%S', dayjs: 'ss', datefns: 'ss' },
	sec1: { java: 's', sdf: 's', pg: 'FMSS', dayjs: 's', datefns: 's' },
	ms3: { java: 'SSS', sdf: 'SSS', pg: 'MS', dayjs: 'SSS', datefns: 'SSS' },
	us6: { java: 'SSSSSS', mysql: '%f', pg: 'US', python: '%f' },
	ns9: { java: 'SSSSSSSSS' },
	ampm: { java: 'a', sdf: 'a', mysql: '%p', pg: 'AM', python: '%p', dayjs: 'A', datefns: 'a' },
	offsetColon: { java: 'XXX', sdf: 'XXX', pg: 'TZH:TZM', python: '%:z', dayjs: 'Z', datefns: 'XXX' },
	offsetNoColon: { java: 'xx', sdf: 'Z', python: '%z', dayjs: 'ZZ', datefns: 'xx' },
	isoYear: { mysql: '%x', pg: 'IYYY', python: '%G', datefns: 'RRRR' },
	isoWeek: { mysql: '%v', pg: 'IW', python: '%V', datefns: 'II' },
	quarter: { java: 'Q', pg: 'Q', datefns: 'Q' },
	dayOrdinal: { mysql: '%D', pg: 'FMDDth', datefns: 'do' },
	weekYearSun: { java: 'YYYY', sdf: 'YYYY' },
	weekSun: { java: 'ww', sdf: 'ww', datefns: 'ww' }
};

function quoteLit(d: Dialect, s: string): string {
	if (!s) return '';
	switch (d) {
		case 'java': case 'sdf': case 'datefns':
			return /[A-Za-z']/.test(s) ? `'${s.replace(/'/g, "''")}'` : s;
		case 'mysql': case 'python':
			return s.replace(/%/g, '%%');
		case 'pg':
			return /[A-Za-z]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
		case 'dayjs':
			return /[A-Za-z]/.test(s) ? `[${s}]` : s;
	}
}

export function convert(from: Dialect, p: string, to: Dialect): { pattern: string; missing: string[] } {
	const toks = tokenize(from, p);
	const missing: string[] = [];
	let out = '';
	let litBuf = '';
	const flush = () => {
		out += quoteLit(to, litBuf);
		litBuf = '';
	};
	for (const t of toks) {
		if (t.kind === 'literal') {
			litBuf += t.fmt ? t.fmt({ y: 0, mo: 1, d: 1, h: 0, mi: 0, s: 0, nanos: 0, offset: 0 }, 'en') : t.src;
			continue;
		}
		const sp = t.canon ? SPELL[t.canon][to] : undefined;
		flush();
		if (sp) out += sp;
		else {
			missing.push(t.src);
			out += `‹${t.src}›`;
		}
	}
	flush();
	return { pattern: out, missing };
}

export const SAMPLE_TIMES = ['2024-12-29T23:05:09.123456789+09:00[Asia/Seoul]', '2024-12-30T07:08:03.000500+09:00[Asia/Seoul]', '2023-01-01T00:00:00+09:00[Asia/Seoul]', '2020-02-29T12:30:45.5+09:00[Asia/Seoul]', '2024-07-04T00:00:00Z[UTC]'];
