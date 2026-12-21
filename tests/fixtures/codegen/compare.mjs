// 원래 JSON 과 생성한 타입으로 읽고 다시 쓴 JSON 을 비교한다: 숫자는 값으로(1.0 = 1, 1e3 = 1000), 원래 없던 키는 null 이면 같다고 본다.
// 시각은 같은 순간이면 "시간대 바뀜" 으로 따로 적는다
import { parseJson } from '../../../src/lib/json.ts';

function num(raw) {
	const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw);
	let digits = m[2] + (m[3] ?? '');
	let exp = +(m[4] ?? 0) - (m[3] ?? '').length;
	digits = digits.replace(/^0+/, '');
	if (!digits) return '0';
	while (digits.endsWith('0')) (digits = digits.slice(0, -1)), exp++;
	return `${m[1]}${digits}e${exp}`;
}
const TS = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?(Z|[+-]\d\d:?\d\d)$/;
function instant(s) {
	const m = TS.exec(s);
	if (!m) return null;
	const off = m[8] === 'Z' ? 0 : (m[8][0] === '-' ? -1 : 1) * (+m[8].slice(1, 3) * 60 + +m[8].slice(-2));
	const sec = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)) / 1000 - off * 60;
	return `${sec}.${(m[7] ?? '').replace(/0+$/, '')}`;
}

export function diff(a, b, path = '$', out = []) {
	if (a.t === 'num' && b.t === 'num') {
		if (num(a.raw) !== num(b.raw)) out.push(`${path}: ${a.raw} → ${b.raw}`);
	} else if (a.t === 'str' && b.t === 'str') {
		if (a.v !== b.v) out.push(instant(a.v) && instant(a.v) === instant(b.v) ? `${path}: 시간대 바뀜 ${a.v} → ${b.v}` : `${path}: ${JSON.stringify(a.v)} → ${JSON.stringify(b.v)}`);
	} else if (a.t === 'arr' && b.t === 'arr') {
		if (a.items.length !== b.items.length) out.push(`${path}: 길이 ${a.items.length} → ${b.items.length}`);
		a.items.forEach((x, i) => b.items[i] && diff(x, b.items[i], `${path}[${i}]`, out));
	} else if (a.t === 'obj' && b.t === 'obj') {
		const bm = new Map(b.entries);
		for (const [k, v] of a.entries) {
			if (!bm.has(k)) out.push(`${path}.${k}: 빠짐`);
			else diff(v, bm.get(k), `${path}.${k}`, out);
		}
		const am = new Set(a.entries.map(([k]) => k));
		for (const [k, v] of b.entries) if (!am.has(k) && v.t !== 'null') out.push(`${path}.${k}: 생김`);
	} else if (a.t !== b.t || (a.t === 'bool' && a.v !== b.v)) out.push(`${path}: ${a.t} → ${b.t}`);
	return out;
}

/** 원문 두 개 → 다른 곳 목록 (출력이 ERROR 면 그 줄) */
export function compareText(orig, got) {
	if (got.startsWith('ERROR')) return [got];
	return diff(parseJson(orig, true).node, parseJson(got, true).node);
}
