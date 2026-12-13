import { it } from 'vitest';
// homoglyph.ts 단위 테스트. 시험 문자열은 코드 포인트로 적어 눈으로 헷갈리지 않게 한다.
import assert from 'node:assert/strict';
import { analyze, fixLatin, scriptOf } from '../../src/lib/homoglyph.ts';
const CYR_A = 'а', CYR_O = 'о', CYR_E = 'е', CYR_C = 'с', CYR_P = 'р', GRK_O = 'ο';

it('한 단어 안에 라틴과 키릴이 섞임', () => {
	const t = `spring.datasource.url=jdbc:postgresql://db.ex${CYR_A}mple.com:5432/app`;
	const r = analyze(t);
	assert.equal(r.hits.length, 1);
	const h = r.hits[0];
	assert.deepEqual([h.kind, h.level, h.token, h.skeleton], ['mixed', 'danger', `ex${CYR_A}mple`, 'example']);
	assert.deepEqual([h.line, h.col], [1, t.indexOf('ex') + 1]);
	assert.equal(h.chars[0].cp, 0x430);
	assert.equal(h.chars[0].script, 'Cyrillic');
	assert.equal(fixLatin(t, r.hits), 'spring.datasource.url=jdbc:postgresql://db.example.com:5432/app');
});

it('라틴 글 속 통째로 키릴인 단어, 그리스 ο', () => {
	const r = analyze(`call the ${CYR_C}${CYR_O}${CYR_P}${CYR_E} service`);
	assert.deepEqual(r.hits.map((h) => [h.kind, h.skeleton]), [['whole', 'cope']]);
	assert.equal(analyze(`g${GRK_O}ogle`).hits[0].skeleton, 'google');
});

it('정상: 한글+라틴, 러시아어 문장, 일반 영어', () => {
	assert.deepEqual(analyze('Spring Boot 설정에서 server.port 를 바꿈').hits, []);
	assert.deepEqual(analyze('Привет, как дела? Это обычный текст.').hits, []);
	assert.deepEqual(analyze('The quick brown fox jumps over the lazy dog').hits, []);
});

it('전각·수학 글자는 주의', () => {
	const r = analyze('ＩＤ 와 \u{1D41A}dmin');
	assert.deepEqual(r.hits.map((h) => [h.kind, h.level, h.skeleton]), [['compat', 'warn', 'ID'], ['compat', 'warn', 'admin']]);
});

it('xn-- 도메인을 풀어 섞인 문자를 찾음', () => {
	// xn--pple-43d.com = аpple.com (첫 글자 키릴 а)
	const r = analyze('see https://xn--pple-43d.com/login');
	assert.equal(r.punycode.length, 1);
	assert.equal(r.punycode[0].unicode, `${CYR_A}pple.com`);
	assert.equal(r.punycode[0].hits[0].skeleton, 'apple');
});

it('스크립트 판별', () => {
	assert.equal(scriptOf('a'), 'Latin');
	assert.equal(scriptOf(CYR_A), 'Cyrillic');
	assert.equal(scriptOf(GRK_O), 'Greek');
	assert.equal(scriptOf('한'), 'Hangul');
	assert.equal(scriptOf('.'), 'Common');
});
