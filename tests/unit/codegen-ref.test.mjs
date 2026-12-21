import { it } from 'vitest';
// JSON → 코드(codegen.ts)를 까다로운 예제(tests/fixtures/codegen/samples: 예약어·겹치는 이름·빈 키·따옴표 키, Long 을 넘는 수, null 원소, 날짜 아닌 날짜 꼴)로
// kotlinc 2.5·javac 21·tsc 7.1·go 1.27 에 넣고, 만든 타입으로 같은 JSON 을 읽고 다시 쓴 결과와 맞춘다 (out/, make.sh·Docker 시험 codegen 이 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compareText } from '../fixtures/codegen/compare.mjs';

const FX = new URL('../fixtures/codegen/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, FX), 'utf8');
const SAMPLES = fs.readdirSync(new URL('samples/', FX)).map((f) => f.replace(/\.json$/, ''));
const RUNNERS = ['kj-jackson2', 'kj-jackson3', 'jj-jackson2', 'jj-jackson3', 'kx', 'go'];

// 다시 쓴 JSON 이 원래와 다른 곳: 모두 이유가 있는 것만
const ALLOWED = [
	// 같은 값을 다르게 적음
	/: "\d{4}-\d\d-\d\dT[\d:.]+" → "\d{4}-\d\d-\d\dT[\d:.]+"$/, // .250 → .25
	/\.uuidUpper: "[0-9A-F-]+" → "[0-9a-f-]+"$/,
	/: 시간대 바뀜 .*\+09:00 → .*Z$/ // Jackson 기본(ADJUST_DATES_TO_CONTEXT_TIME_ZONE): 같은 순간을 UTC 로. 안내함
];
// 읽고 다시 쓸 때 null 값 키를 생략하는 쪽 (kotlinx 의 encodeDefaults=false, Go 의 omitempty): 원래 null 이었던 키만
const NULL_DROPPED = new Set(['kx', 'go']);

it('네 언어 모두 컴파일된다 (tsc --strict 는 예제 값을 그 타입에 대입해 모르는 키·틀린 타입도 잡음)', () => {
	assert.equal(read('out/compile-jvm.txt'), '');
	assert.equal(read('out/compile-go.txt'), '');
	assert.equal(read('out/tsc.txt'), '');
});

it('만든 타입으로 예제를 읽고 다시 쓰면 같은 JSON (모르는 키는 실패로 읽음)', () => {
	const bad = [];
	for (const r of RUNNERS)
		for (const s of SAMPLES) {
			const p = s.replace(/-/g, '_');
			const orig = read(`samples/${s}.json`);
			const got = read(`out/${r}/${p}.json`);
			for (const d of compareText(orig, got)) {
				if (ALLOWED.some((re) => re.test(d))) continue;
				if (NULL_DROPPED.has(r) && / 빠짐$/.test(d) && nullAt(orig, d)) continue;
				// 빈 이름 키: Jackson 은 @JsonIgnoreProperties("") 로 건너뜀 (안내함)
				if (/^(kj|jj)-/.test(r) && d === '$.: 빠짐') continue;
				// Go 태그로 적을 수 없는 키 (따옴표·역슬래시·쉼표): json:"-" 로 두고 안내함
				if (r === 'go' && s === 'keywords' && d === 'ERROR json: unknown field "quote\\"d"') continue;
				// kotlinx 는 Long·ULong 을 넘는 음수를 다시 쓸 때 Double 로 (안내함)
				if (r === 'kx' && d === '$.negBeyond: -9223372036854775809 → -9.223372036854776E18') continue;
				bad.push(`${r} ${s} ${d}`);
			}
		}
	assert.deepEqual(bad, []);
});

/** "$.a.b[0].c: 빠짐" 의 원래 값이 null 인지 */
function nullAt(orig, d) {
	let v = JSON.parse(orig);
	for (const m of d.replace(/: 빠짐$/, '').slice(1).matchAll(/\.([^.[]+)|\[(\d+)\]/g)) v = v?.[m[1] ?? +m[2]];
	return v === null;
}

it('고친 것: 이름 겹침·$·빈 키·날짜 아닌 날짜·+0900·Go null 원소·kotlinx BigInteger·Kotlin aB 게터', async () => {
	const { generate, DEFAULT_OPTIONS } = await import('../../src/lib/codegen.ts');
	const kw = read('samples/keywords.json');
	const k = generate(kw, { ...DEFAULT_OPTIONS, lang: 'kotlin' }).code;
	assert.match(k, /val userId: Long,\n    @JsonProperty\("user_id"\)\n    val userId2: Long,\n    @JsonProperty\("user-id"\)\n    val userId3: Int,/);
	assert.match(k, /@JsonProperty\("\\\$ref"\)/);
	assert.match(k, /@JsonProperty\("a\.b"\)\n    @get:JsonProperty\("a\.b"\)\n    val aB: Int,/);
	assert.match(k, /^@JsonIgnoreProperties\(""\)\ndata class Root\(/m);
	assert.match(k, /val map: Map2,/); // 클래스 이름이 kotlin.collections.Map 을 가리지 않게
	const j = generate(kw, { ...DEFAULT_OPTIONS, lang: 'java' }).code;
	assert.match(j, /^@JsonIgnoreProperties\(""\)\npublic record Root\(/m);
	assert.match(j, /long userId,\n {8}@JsonProperty\("user_id"\) long userId2,/);
	const g = generate(kw, { ...DEFAULT_OPTIONS, lang: 'go' });
	assert.match(g.code, /`json:"-"`/);
	assert.ok(g.notes.some((n) => n.includes('quote"d')));
	const d = generate(read('samples/dates.json'), { ...DEFAULT_OPTIONS, lang: 'java' }).code;
	for (const [f, t] of [['utc', 'OffsetDateTime'], ['offset', 'OffsetDateTime'], ['local', 'LocalDateTime'], ['date', 'LocalDate'], ['badDate', 'String'], ['notDate', 'String'], ['offsetNoColon', 'String'], ['uuidUpper', 'UUID']])
		assert.match(d, new RegExp(`\\b${t} ${f}\\b`), f);
	const a = generate(read('samples/arrays.json'), { ...DEFAULT_OPTIONS, lang: 'go' }).code;
	assert.match(a, /WithNulls +\[\]\*WithNull\b/);
	assert.match(a, /StrOrNull +\[\]\*string\b/);
	const n = generate(read('samples/numbers.json'), { ...DEFAULT_OPTIONS, lang: 'kotlin', annotations: 'kotlinx' });
	assert.match(n.code, /val beyondLong: JsonPrimitive,/);
	assert.ok(generate(read('samples/dates.json'), { ...DEFAULT_OPTIONS, lang: 'kotlin' }).notes.some((x) => x.includes('ADJUST_DATES_TO_CONTEXT_TIME_ZONE')));
});
