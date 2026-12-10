/**
 * jq 실행: jq-wasm (jq 1.8 을 WebAssembly 로). 처음 쓸 때만 wasm(약 0.9MB)을 내려받는다.
 */
import type { JqResult } from 'jq-wasm';

type Handle = { raw: (input: string, query: string, flags?: string[]) => JqResult; version: string };
let handle: Promise<Handle> | null = null;

export function loadJq(): Promise<Handle> {
	handle ??= (async () => {
		const [{ loadJq }, { default: wasmURL }] = await Promise.all([import('jq-wasm'), import('jq-wasm/jq.wasm?url')]);
		return (await loadJq({ wasmURL })) as unknown as Handle;
	})();
	handle.catch(() => (handle = null));
	return handle;
}

export type JqFlags = { raw: boolean; compact: boolean; slurp: boolean; sortKeys: boolean; nullInput: boolean; rawInput: boolean; tab: boolean };
export const NO_FLAGS: JqFlags = { raw: false, compact: false, slurp: false, sortKeys: false, nullInput: false, rawInput: false, tab: false };

export function flagArgs(f: JqFlags): string[] {
	return [f.raw && '-r', f.compact && '-c', f.slurp && '-s', f.sortKeys && '-S', f.nullInput && '-n', f.rawInput && '-R', f.tab && '--tab'].filter(Boolean) as string[];
}

/** jq 명령줄로 (복사용) */
export function cliCommand(filter: string, f: JqFlags, file = 'data.json'): string {
	const q = `'${filter.replace(/'/g, `'\\''`)}'`;
	return ['jq', ...flagArgs(f), q, f.nullInput ? '' : file].filter(Boolean).join(' ');
}

export type JqOutput = { stdout: string; stderr: string; exitCode: number; ms: number };

export async function runJq(input: string, filter: string, f: JqFlags): Promise<JqOutput> {
	const jq = await loadJq();
	const t0 = performance.now();
	const r = jq.raw(input, filter, flagArgs(f));
	return { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode, ms: performance.now() - t0 };
}

/** 자주 쓰는 jq 식 */
export const JQ_EXAMPLES: [string, string][] = [
	['.', '보기 좋게'],
	['.[] | select(.status == "PAID")', '조건으로 거르기'],
	['map({id, total: (.price * .qty)})', '필드 골라 새 객체'],
	['map(.price * .qty) | add', '합계'],
	['group_by(.status) | map({status: .[0].status, count: length})', '그룹별 개수'],
	['sort_by(-.price) | .[0:3]', '정렬·상위 3개'],
	['[.[].tags[]] | unique', '중첩 배열 펼쳐 중복 제거'],
	['.[] | [.id, .customer.name, .price] | @csv', 'CSV 로 (-r 과 함께)'],
	['map(select(.customer.city | test("^서울")))', '정규식'],
	['[paths(scalars) | map(tostring) | join(".")]', '모든 값의 경로'],
	['to_entries | map("\\(.key)=\\(.value)")', '키=값'],
	['.. | numbers', '숫자만 모두']
];

export const JSONPATH_EXAMPLES: [string, string][] = [
	['$[*].customer.name', '모든 고객 이름'],
	["$[?@.status == 'PAID']", '조건으로 거르기'],
	['$[?@.price > 20000].id', '값 비교'],
	['$..price', '어디에 있든 price'],
	['$[-1:]', '마지막 하나 (슬라이스)'],
	['$[?length(@.tags) > 1]', 'length() 함수'],
	["$[?match(@.customer.city, '서울.*')]", 'match() 정규식'],
	['$[0,2].id', '여러 인덱스']
];

export const SAMPLE_JSON = JSON.stringify(
	[
		{ id: 1, status: 'PAID', price: 12000, qty: 2, customer: { name: '김민준', city: '서울특별시' }, tags: ['new', 'mobile'] },
		{ id: 2, status: 'SHIPPED', price: 35000, qty: 1, customer: { name: '이서연', city: '부산광역시' }, tags: ['vip'] },
		{ id: 3, status: 'PAID', price: 8900, qty: 5, customer: { name: '박지호', city: '서울특별시' }, tags: [] },
		{ id: 4, status: 'CANCEL', price: 21000, qty: 1, customer: { name: '최수아', city: '대구광역시' }, tags: ['mobile', 'coupon'] }
	],
	null,
	2
);
