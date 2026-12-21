/** 시간대 변환 유틸 (Intl만 사용, 외부 라이브러리 없음) */

export const KST = 'Asia/Seoul';

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(timeZone: string) {
	let f = dtfCache.get(timeZone);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			era: 'short'
		});
		dtfCache.set(timeZone, f);
	}
	return f;
}

/** epoch ms 시점의 해당 시간대 벽시계 값 */
export function zonedParts(epochMs: number, timeZone: string): Parts {
	const p = Object.fromEntries(dtf(timeZone).formatToParts(new Date(epochMs)).map((x) => [x.type, x.value]));
	let year = Number(p.year);
	if (p.era === 'BC' || p.era === 'B') year = 1 - year;
	return { year, month: Number(p.month), day: Number(p.day), hour: Number(p.hour), minute: Number(p.minute), second: Number(p.second) };
}

/** 해당 시점의 UTC 오프셋 (ms, 예: KST = +9h) */
export function zoneOffsetMs(epochMs: number, timeZone: string): number {
	const p = zonedParts(epochMs, timeZone);
	const asUtc = utc(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
	return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/** Date.UTC는 0~99년을 1900년대로 해석하므로 직접 보정 */
function utc(y: number, mo: number, d: number, h: number, mi: number, s: number, ms: number) {
	const t = new Date(Date.UTC(2000, mo, d, h, mi, s, ms));
	t.setUTCFullYear(y);
	return t.getTime();
}

/** 시간대 기준 벽시계 시각 → epoch ms (DST 경계 보정 포함) */
export function wallToEpoch(y: number, mo: number, d: number, h: number, mi: number, s: number, ms: number, timeZone: string): number {
	const guess = utc(y, mo - 1, d, h, mi, s, ms);
	// 앞뒤 36시간의 오프셋을 후보로: 오프셋이 -12h ~ +14h 라 실제 시점은 guess 에서 최대 14시간 떨어지고,
	// Apia 처럼 하루를 건너뛰는 전환도 있다 (예전엔 ±12시간만 봐서 Chatham +12:45·Apia +13 의 전환 근처가 한 시간 틀렸다)
	const offs = new Set<number>();
	for (let k = -6; k <= 6; k++) offs.add(zoneOffsetMs(guess + k * 6 * 3600_000, timeZone));
	const cands = [...offs].map((o) => guess - o);
	const valid = cands.filter((t) => zoneOffsetMs(t, timeZone) === guess - t);
	// 겹치는 시간(가을)이면 앞쪽 시점 — Java ZonedDateTime과 동일
	if (valid.length) return Math.min(...valid);
	// 없는 시간(봄)이면 전환 전 오프셋 기준 → 앞으로 밀림 (02:30 → 03:30): 그 시점에선 오프셋이 이미 커져 있다
	const gap = cands.filter((t) => zoneOffsetMs(t, timeZone) > guess - t);
	return gap.length ? Math.min(...gap) : guess - zoneOffsetMs(guess, timeZone);
}

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');
const yearStr = (y: number) => (y < 0 ? '-' + pad(-y, 6) : y > 9999 ? '+' + pad(y, 6) : pad(y, 4));

/** +09:00. 1900 년 전후 지방 평균시(LMT, 서울 +08:27:52)처럼 초가 있으면 Java·ISO 8601 처럼 :ss 까지 (colon=false 인 RFC 2822 꼴은 분까지만 적을 수 있어 반올림) */
export function formatOffset(offsetMs: number, colon = true): string {
	const total = Math.round(offsetMs / 1000);
	const a = Math.abs(total);
	const sign = total < 0 ? '-' : '+';
	if (!colon) {
		const m = Math.round(a / 60);
		return `${sign}${pad(Math.floor(m / 60))}${pad(m % 60)}`;
	}
	return `${sign}${pad(Math.floor(a / 3600))}:${pad(Math.floor(a / 60) % 60)}${a % 60 ? ':' + pad(a % 60) : ''}`;
}

const WEEK_KO = ['일', '월', '화', '수', '목', '금', '토'];
const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type Zoned = {
	date: string; // 2026-12-09
	time: string; // 23:00:00.123
	weekday: string; // 화
	offset: string; // +09:00
	iso: string; // 2026-12-09T23:00:00.123+09:00
	rfc2822: string; // Wed, 09 Dec 2026 23:00:00 +0900
};

export function formatZoned(epochMs: number, timeZone: string, fraction = ''): Zoned {
	const p = zonedParts(epochMs, timeZone);
	const off = zoneOffsetMs(epochMs, timeZone);
	const ms = ((epochMs % 1000) + 1000) % 1000;
	const frac = pad(ms, 3) + fraction;
	const dow = new Date(utc(p.year, p.month - 1, p.day, 0, 0, 0, 0)).getUTCDay();
	const date = `${yearStr(p.year)}-${pad(p.month)}-${pad(p.day)}`;
	const time = `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}.${frac}`;
	const offset = formatOffset(off);
	return {
		date,
		time,
		weekday: WEEK_KO[dow],
		offset,
		iso: `${date}T${time}${off === 0 && timeZone === 'UTC' ? 'Z' : offset}`,
		rfc2822: `${WEEK_EN[dow]}, ${pad(p.day)} ${MONTH_EN[p.month - 1]} ${p.year} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} ${formatOffset(off, false)}`
	};
}

export function relativeKo(epochMs: number, now = Date.now()): string {
	const diff = (epochMs - now) / 1000;
	const abs = Math.abs(diff);
	const units: [number, string][] = [
		[31536000, '년'],
		[2592000, '개월'],
		[86400, '일'],
		[3600, '시간'],
		[60, '분'],
		[1, '초']
	];
	if (abs < 1) return '지금';
	const [sec, label] = units.find(([s]) => abs >= s)!;
	return `${Math.floor(abs / sec)}${label} ${diff > 0 ? '후' : '전'}`;
}

// ── 입력 해석 ──────────────────────────────

export type Unit = 's' | 'ms' | 'us' | 'ns';
export const UNIT_LABEL: Record<Unit, string> = { s: '초', ms: '밀리초', us: '마이크로초', ns: '나노초' };
const UNIT_NS: Record<Unit, bigint> = { s: 1_000_000_000n, ms: 1_000_000n, us: 1_000n, ns: 1n };

/** 정밀도를 잃지 않도록 나노초(BigInt) 기준으로 보관 */
export type Instant = { ns: bigint; detected: string };

export function guessUnit(intDigits: bigint): Unit {
	const a = intDigits < 0n ? -intDigits : intDigits;
	if (a < 100_000_000_000n) return 's'; // ~5138년까지
	if (a < 100_000_000_000_000n) return 'ms';
	if (a < 100_000_000_000_000_000n) return 'us';
	return 'ns';
}

const DATE_RE =
	// 연도는 +10000(Java)·+010000(ECMAScript) 꼴도, 오프셋은 PostgreSQL 이 찍는 +09(시만)와 LMT 의 +08:27:52(초까지)도 받는다
	// 날짜 구분은 - 말고 / . 도 (2026/03/15, 2026.03.15: 브라우저마다 Date.parse 가 읽기도 하고 못 읽기도 한다), 끝의 UTC·GMT 는 Z 로
	/^([+-]?\d{4,6})([-/.])(\d{1,2})\2(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|UTC|GMT|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?$/i;

/** Date.parse 에 넘기는 글에 시간대가 적혀 있는지: GMT+0900, +09:00, -0500, UTC, Z, EST 같은 약어 */
const ZONE_WORD = /\b(?:GMT|UTC|UT|Z)\b|[+-]\d{2}:?\d{2}\b|\b[ECMP][SD]T\b/i;

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** 숫자(epoch) 또는 날짜 문자열을 해석한다. 오프셋 없는 날짜는 inputZone 기준. */
export function parseInstant(input: string, unit: Unit | 'auto', inputZone: string): Instant {
	const s = input.trim();
	if (!s) throw new Error('입력이 비어 있습니다');
	if (/^now$/i.test(s) || s === '지금') return { ns: BigInt(Date.now()) * 1_000_000n, detected: '현재 시각' };

	const num = /^(-?\d+)(?:\.(\d+))?$/.exec(s);
	if (num) {
		const int = BigInt(num[1]);
		const u = unit === 'auto' ? guessUnit(int) : unit;
		const scale = UNIT_NS[u];
		let ns = int * scale;
		if (num[2]) {
			const fracDigits = num[2].slice(0, 9);
			const frac = (BigInt(fracDigits.padEnd(9, '0')) * scale) / 1_000_000_000n;
			ns += int < 0n || num[1].startsWith('-') ? -frac : frac;
		}
		return { ns, detected: `Unix 타임스탬프 (${UNIT_LABEL[u]}${unit === 'auto' ? ', 자동 감지' : ''})` };
	}

	const m = DATE_RE.exec(s);
	if (m) {
		const [, y, , mo, d, h = '0', mi = '0', sec = '0', fracStr = '', zone] = m;
		const off = zone && /^(utc|gmt)$/i.test(zone) ? 'Z' : zone;
		// 없는 날짜·시각은 넘겨 계산하지 않고 거부한다 (Java LocalDateTime·Python datetime 처럼. 예전엔 2월 30일 → 3월 2일)
		const daysIn = new Date(Date.UTC(2000, Number(mo), 0)).getUTCDate() - (Number(mo) === 2 && !isLeap(Number(y)) ? 1 : 0);
		if (+mo < 1 || +mo > 12) throw new Error(`없는 월입니다: ${mo}`);
		if (+d < 1 || +d > daysIn) throw new Error(`없는 날짜입니다: ${Number(y)}년 ${Number(mo)}월은 ${daysIn}일까지입니다`);
		if (+h > 23 || +mi > 59 || +sec > 59) throw new Error(`없는 시각입니다: ${h}:${mi}:${sec} (00:00:00 ~ 23:59:59)`);
		if (off && !/^z$/i.test(off)) {
			const dg = off.replace(/[^\d]/g, '');
			if (+dg.slice(0, 2) > 18 || +dg.slice(2, 4) > 59 || +dg.slice(4) > 59) throw new Error(`없는 오프셋입니다: ${off} (-18:00 ~ +18:00)`);
		}
		const frac9 = fracStr.padEnd(9, '0');
		const ms = Number(frac9.slice(0, 3));
		const subMs = BigInt(frac9.slice(3));
		let epochMs: number;
		let detected: string;
		if (off) {
			const sign = off === 'Z' || off === 'z' ? 0 : off[0] === '-' ? -1 : 1;
			const digits = off.replace(/[^\d]/g, '');
			const offMs = sign === 0 ? 0 : sign * ((Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))) * 60 + Number(digits.slice(4))) * 1000;
			const t = new Date(Date.UTC(2000, Number(mo) - 1, Number(d), Number(h), Number(mi), Number(sec), ms));
			t.setUTCFullYear(Number(y));
			epochMs = t.getTime() - offMs;
			detected = `날짜 (오프셋 ${off.toUpperCase() === 'Z' ? 'UTC' : off})`;
		} else {
			epochMs = wallToEpoch(Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(sec), ms, inputZone);
			detected = `날짜 (${inputZone} 기준)`;
		}
		if (Number.isNaN(epochMs)) throw new Error('잘못된 날짜입니다');
		return { ns: BigInt(epochMs) * 1_000_000n + subMs, detected };
	}

	const parsed = Date.parse(s); // RFC 2822, "Mar 15, 2026 10:00 AM" 등
	if (!Number.isNaN(parsed)) {
		// 시간대가 적힌 글이면 그대로. 없으면 Date.parse 는 브라우저(컴퓨터)의 시간대로 읽으므로, 그 벽시계 값을 inputZone 기준으로 다시 읽는다
		if (ZONE_WORD.test(s)) return { ns: BigInt(parsed) * 1_000_000n, detected: '날짜 문자열 (브라우저 파서)' };
		const t = new Date(parsed);
		const ms = wallToEpoch(t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes(), t.getSeconds(), t.getMilliseconds(), inputZone);
		return { ns: BigInt(ms) * 1_000_000n, detected: `날짜 문자열 (브라우저 파서, ${inputZone} 기준)` };
	}
	throw new Error('인식할 수 없는 형식입니다. 예: 1733752800, 2026-12-09 23:00:00, 2026-12-09T14:00:00Z');
}

/** BigInt 나노초 → epoch ms(정수) + ms 아래 6자리 */
export function splitNs(ns: bigint): { ms: number; subMs: string } {
	let ms = ns / 1_000_000n;
	let rem = ns % 1_000_000n;
	if (rem < 0n) {
		rem += 1_000_000n;
		ms -= 1n;
	}
	return { ms: Number(ms), subMs: rem.toString().padStart(6, '0') };
}

export function epochIn(ns: bigint, unit: Unit): string {
	const scale = UNIT_NS[unit];
	const q = ns / scale;
	const r = ns % scale;
	if (r === 0n) return q.toString();
	// 소수점 표시 (s/ms/us 단위에 나머지가 있으면)
	const digits = scale.toString().length - 1;
	const neg = ns < 0n;
	const absQ = (neg ? -ns : ns) / scale;
	const absR = (neg ? -ns : ns) % scale;
	return `${neg ? '-' : ''}${absQ}.${absR.toString().padStart(digits, '0').replace(/0+$/, '')}`;
}
