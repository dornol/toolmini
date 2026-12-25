/**
 * jstat -gcutil / -gc (그리고 -gcold 처럼 숫자 열만 있는 -gc* 출력) 읽기: GC 로그를 못 켠 서버에서 잰 GC 상태.
 * 정답: tests/fixtures/jstat/make.sh 가 JDK 8·17·21·25 × Serial·Parallel·G1 × 누수·정상 부하로 찍은 실제 출력
 */

import type { Hint } from './gclog';

/** 열 이름 → 값 (「-」 은 null: G1 의 S0·S1, JDK 8 이 아닌데 동시 GC 가 없는 Serial 의 CGCT 등) */
export type JstatRow = Record<string, number | null>;
export type Jstat = { cols: string[]; rows: JstatRow[]; kind: 'gcutil' | 'gc' | 'other'; hasTime: boolean };

const KNOWN = new Set(
	'Timestamp S0 S1 E O M CCS YGC YGCT FGC FGCT CGC CGCT GCT S0C S1C S0U S1U EC EU OC OU MC MU CCSC CCSU NGCMN NGCMX NGC OGCMN OGCMX OGC MCMN MCMX CCSMN CCSMX TT MTT DSS'.split(' ')
);
const NUM = /^(?:-|\d+(?:\.\d+)?)$/;

function header(line: string): string[] | null {
	const t = line.trim().split(/\s+/);
	if (t.length < 4 || !t.includes('YGC') || !t.includes('FGC')) return null;
	return t.every((c) => KNOWN.has(c)) ? t : null;
}

/** 머리 줄(YGC·FGC 가 있고 아는 열 이름만) 다음에 같은 개수의 숫자 줄이 하나라도 있으면 */
export function isJstat(text: string): boolean {
	const lines = text.split(/\r?\n/);
	for (let i = 0; i < lines.length && i < 50; i++) {
		const h = header(lines[i]);
		if (!h) continue;
		const next = lines.slice(i + 1).find((l) => l.trim());
		if (!next) return false;
		const t = next.trim().split(/\s+/);
		return t.length === h.length && t.every((x) => NUM.test(x));
	}
	return false;
}

export function parseJstat(text: string): Jstat | null {
	let cols: string[] | null = null;
	const rows: JstatRow[] = [];
	for (const line of text.split(/\r?\n/)) {
		if (!line.trim()) continue;
		const h = header(line);
		if (h) {
			// -h N 으로 머리 줄이 되풀이되어도 같은 열이면 이어 읽는다
			if (!cols) cols = h;
			else if (h.join(' ') !== cols.join(' ')) break;
			continue;
		}
		if (!cols) continue;
		const t = line.trim().split(/\s+/);
		if (t.length !== cols.length || !t.every((x) => NUM.test(x))) continue;
		const r: JstatRow = {};
		cols.forEach((c, i) => (r[c] = t[i] === '-' ? null : +t[i]));
		rows.push(r);
	}
	if (!cols || !rows.length) return null;
	const kind = cols.includes('O') && cols.includes('E') ? 'gcutil' : cols.includes('OU') && cols.includes('EU') && cols.includes('S0C') ? 'gc' : 'other';
	return { cols, rows, kind, hasTime: cols[0] === 'Timestamp' };
}

/** 그 줄의 Old 사용률(%): -gcutil 은 O, -gc·-gcold 는 OU / OC */
export function oldPct(r: JstatRow): number | null {
	if (r.O !== undefined) return r.O;
	if (r.OU != null && r.OC) return (r.OU / r.OC) * 100;
	return null;
}

export type JstatSummary = {
	samples: number;
	/** -t 가 있을 때: 첫 줄부터 끝 줄까지 초 */
	durationS: number | null;
	young: number;
	full: number;
	/** 동시 GC (G1 의 Remark·Cleanup 등). JDK 8 은 열이 없어 null */
	concurrent: number | null;
	/** 잰 동안 늘어난 GC 시간 (초) */
	gcTimeS: number;
	/** gcTimeS / durationS (%) */
	gcTimePct: number | null;
	oldFirst: number | null;
	oldLast: number | null;
	oldMax: number | null;
	/** Full GC 가 일어난 직후 줄의 Old (%) 들 */
	oldAfterFull: number[];
	hints: Hint[];
};

const delta = (rows: JstatRow[], c: string) => {
	const a = rows[0][c],
		b = rows[rows.length - 1][c];
	return a == null || b == null ? null : b - a;
};

export function summarize(j: Jstat): JstatSummary {
	const { rows } = j;
	const olds = rows.map(oldPct);
	const oldAfterFull: number[] = [];
	for (let i = 1; i < rows.length; i++) {
		const f0 = rows[i - 1].FGC,
			f1 = rows[i].FGC;
		if (f0 != null && f1 != null && f1 > f0 && olds[i] != null) oldAfterFull.push(olds[i]!);
	}
	const durationS = j.hasTime ? rows[rows.length - 1].Timestamp! - rows[0].Timestamp! : null;
	const gcTimeS = delta(rows, 'GCT') ?? 0;
	const known = olds.filter((x): x is number => x !== null);
	const s: JstatSummary = {
		samples: rows.length,
		durationS,
		young: delta(rows, 'YGC') ?? 0,
		full: delta(rows, 'FGC') ?? 0,
		concurrent: j.cols.includes('CGC') ? delta(rows, 'CGC') : null,
		gcTimeS,
		gcTimePct: durationS && durationS > 0 ? (gcTimeS / durationS) * 100 : null,
		oldFirst: olds[0] ?? null,
		oldLast: olds[olds.length - 1] ?? null,
		oldMax: known.length ? Math.max(...known) : null,
		oldAfterFull,
		hints: []
	};
	s.hints = hints(s, rows);
	return s;
}

const f1 = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });

function hints(s: JstatSummary, rows: JstatRow[]): Hint[] {
	const out: Hint[] = [];
	if (rows.length < 2) {
		out.push({ level: 'info', title: '한 번만 잰 값', body: '변화를 보려면 간격과 횟수를 주세요: jstat -gcutil -t <pid> 1s 60' });
		return out;
	}
	const { oldLast, oldFirst } = s;
	// Full GC 를 했는데도 Old 가 거의 찬 채: 살아 있는 객체가 힙을 채웠다
	if (s.full > 0 && oldLast !== null && oldLast >= 85) {
		const after = s.oldAfterFull.length ? ` (Full GC 직후 Old ${s.oldAfterFull.slice(-3).map(f1).join('% → ')}%)` : '';
		out.push({
			level: 'error',
			title: `Full GC 를 ${f1(s.full)}번 해도 Old 가 ${f1(oldLast)}% 로 찬 채입니다`,
			body: `GC 가 지울 수 없는 살아 있는 객체가 힙을 채우고 있습니다${after}. 메모리 누수이거나 힙이 작습니다: OutOfMemoryError 가 곧 날 수 있으니 힙 덤프(jcmd <pid> GC.heap_dump)로 무엇이 쌓이는지 보세요.`
		});
	} else if (oldFirst !== null && oldLast !== null && oldLast - oldFirst >= 20 && isRising(rows.map(oldPct))) {
		out.push({
			level: 'warning',
			title: `Old 가 ${f1(oldFirst)}% → ${f1(oldLast)}% 로 계속 늘었습니다`,
			body: '잰 동안 한 번도 줄지 않았습니다. 늘어난 만큼이 Full GC (또는 G1 Mixed GC) 뒤에도 남는지 더 길게 재 보세요.'
		});
	} else if (s.full > 0) {
		out.push({ level: 'warning', title: `잰 동안 Full GC ${f1(s.full)}번`, body: 'Full GC 는 애플리케이션을 모두 멈춥니다. 원인은 jstat -gccause 나 GC 로그로 보세요.' });
	}
	if (s.gcTimePct !== null) {
		if (s.gcTimePct >= 10) out.push({ level: 'error', title: `시간의 ${f1(s.gcTimePct)}% 를 GC 에 썼습니다`, body: '처리량이 90% 아래입니다. 힙이 작거나 할당이 너무 많습니다.' });
		else if (s.gcTimePct >= 5) out.push({ level: 'warning', title: `시간의 ${f1(s.gcTimePct)}% 를 GC 에 썼습니다`, body: '처리량 95% 아래: 힙 크기나 할당 속도를 보세요.' });
	} else out.push({ level: 'info', title: 'GC 시간 비율은 -t 로', body: 'jstat -gcutil -t <pid> 1s 60 처럼 -t 를 붙이면 Timestamp 열로 GC 에 쓴 시간 비율도 계산합니다.' });
	return out;
}

/** 줄지 않고 오르기만 (앞 값보다 0.5%p 넘게 떨어진 적 없음) */
function isRising(v: (number | null)[]): boolean {
	const k = v.filter((x): x is number => x !== null);
	for (let i = 1; i < k.length; i++) if (k[i] < k[i - 1] - 0.5) return false;
	return true;
}
