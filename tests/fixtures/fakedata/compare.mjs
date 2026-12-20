// DB 에서 읽은 행(JSON, DB 마다 날짜·불리언·숫자 표기가 다름)과 fakedata.ts 의 값(toJson)을 같은 꼴로 맞춘다
import * as F from '../../../src/lib/fakedata.ts';

const digits = (s) => String(s).replace(/\D/g, '');
/** 컬럼 하나의 값을 비교용 문자열로 */
export function norm(col, v) {
	if (v === null || v === undefined) return null;
	const kind = F.GEN_BY_ID.get(col.gen)?.kind ?? 'text';
	switch (kind) {
		case 'int':
		case 'decimal':
			return String(Number(v));
		case 'bool':
			return v === true || v === 1 || v === '1' || v === 't' ? 'true' : 'false';
		case 'date':
			return String(v).slice(0, 10);
		case 'time':
			return String(v).slice(0, 8);
		case 'datetime':
			return typeof v === 'number' ? String(v) : digits(v).slice(0, 14);
		default:
			return String(v);
	}
}

/** 행 객체(키 대소문자 무시) → 컬럼 순서의 값 배열 */
export function rowValues(cols, obj) {
	const lower = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
	return cols.map((c) => norm(c, lower[c.name.toLowerCase()]));
}

/** 다른 곳만 [행, 컬럼, 기대, 실제] 로 (처음 limit 개) */
export function diff(cols, expectRows, gotRows, limit = 20) {
	const out = [];
	if (expectRows.length !== gotRows.length) out.push(['행 수', '', expectRows.length, gotRows.length]);
	for (let i = 0; i < Math.min(expectRows.length, gotRows.length) && out.length < limit; i++) {
		const e = rowValues(cols, expectRows[i]);
		const g = gotRows[i];
		cols.forEach((c, k) => {
			if (e[k] !== g[k] && out.length < limit) out.push([i + 1, c.name, e[k], g[k]]);
		});
	}
	return out;
}
