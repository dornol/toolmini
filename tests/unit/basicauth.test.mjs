import { it } from 'vitest';
// base64.ts 의 Basic 인증: curl 8.17 의 -u 가 보낸 헤더와 같은지 (tests/fixtures/basicauth: make.sh·Docker 시험 basicauth)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { basicAuth, parseBasic } from '../../src/lib/base64.ts';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/basicauth/${f}`, import.meta.url), 'utf8'));
const CASES = read('cases.json');
const CURL = read('ref-curl.json');

it(`curl -u 와 같은 헤더 (${CASES.length}가지: :·한글·빈 비밀번호·기호·이모지), 풀면 원래 값`, () => {
	CASES.forEach(([u, p], i) => {
		assert.equal(basicAuth(u, p).value, CURL[i], `${u}:${p}`);
		const r = parseBasic(`Authorization: ${CURL[i]}`);
		assert.deepEqual([r.user, r.pass], [u, p]);
	});
});

it('알림과 오류', () => {
	assert.match(basicAuth('a:b', 'c').notes[0], /첫 : 에서/);
	assert.match(basicAuth('홍길동', 'x').notes[0], /UTF-8/);
	assert.deepEqual(basicAuth('a', 'b').notes, []);
	assert.deepEqual(parseBasic('YWRtaW46c2VjcmV0'), { user: 'admin', pass: 'secret', notes: [] });
	assert.deepEqual(parseBasic('proxy-authorization: basic YWRtaW46c2VjcmV0').user, 'admin');
	// Latin-1 (Python requests 가 é 를 넣은 꼴)
	assert.deepEqual(parseBasic('Basic ' + Buffer.from('caf\xe9:x', 'latin1').toString('base64')), { user: 'café', pass: 'x', notes: ['UTF-8 이 아니라 Latin-1 로 읽었습니다'] });
	assert.throws(() => parseBasic('Bearer abc.def'), /Basic 인증 값이 아닙니다/);
	assert.throws(() => parseBasic('Basic ' + btoa('nocolon')), /: 가 없음/);
});
