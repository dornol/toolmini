// /ascii 의 "문자 → 코드" 출력을 각 언어가 실제로 읽는지 확인할 자료: 시험 문자열과 우리 출력 → cases.json
// node_modules/.bin/jiti gen.mjs > cases.json
import { FORMATS } from '../../../src/lib/ascii.ts';

export const STRINGS = ['A', '"\'\\', '\n\r\t\0', '\x7f\x80\x9f\xa0\xff', 'é', '한글', '😀', '￿', '\u{10000}', '\u{10ffff}', 'a b', '#&;<>%', ' ', '\x1b[31m'];
export const KEYS = ['\\u', '\\u{}', '\\U', '\\x', '%', '&#', '&#x', 'css'];

export function cases() {
	return STRINGS.map((s) => ({ s, out: Object.fromEntries(KEYS.map((k) => [k, FORMATS.find((f) => f.key === k).fn(s, FORMATS.find((f) => f.key === k).units[0])])) }));
}

if (process.argv[1]?.endsWith('gen.mjs')) process.stdout.write(JSON.stringify(cases(), null, 1) + '\n');
