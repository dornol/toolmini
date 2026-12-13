// masker.ts: 로그 분석기들이 같이 쓰는 가리기 (값 모으기 · 경계를 지켜 바꾸기). 값은 모두 가상
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as M from '../../src/lib/masker.ts';

it('labeler: 종류별 번호, 같은 값은 한 번, skip·trim·최소 길이', () => {
	const { map, add } = M.labeler({ host: (n) => `host${n}.example`, ip: (n) => `192.0.2.${n}` }, /^localhost$/);
	add('db.corp.internal', 'host');
	add('10.1.2.3', 'ip');
	add('db.corp.internal', 'host');
	add('localhost', 'host');
	add(undefined, 'host');
	add('api.corp.internal', 'host');
	assert.deepEqual([...map], [
		['db.corp.internal', 'host1.example'],
		['10.1.2.3', '192.0.2.1'],
		['api.corp.internal', 'host2.example']
	]);
	const t = M.labeler({ name: (n) => `이름${n}` }, /^KR$/, { trim: true, minLen: 2 });
	t.add('  Sample Org ', 'name');
	t.add('X', 'name');
	t.add(' KR', 'name');
	assert.deepEqual([...t.map], [['Sample Org', '이름1']]);
});

it('replacer: 긴 값부터, 낱말 경계를 지켜 바꾼다', () => {
	const map = new Map([
		['corp.internal', 'host1.example'],
		['db.corp.internal', 'host2.example'],
		['10.1.2.3', '192.0.2.1']
	]);
	const r = M.replacer(map);
	assert.equal(r('db.corp.internal corp.internal 10.1.2.3'), 'host2.example host1.example 192.0.2.1');
	// 더 긴 이름·숫자의 일부는 그대로
	assert.equal(r('xcorp.internal corp.internal.com 10.1.2.34 110.1.2.3'), 'xcorp.internal corp.internal.com 10.1.2.34 110.1.2.3');
	// 바꿀 게 없으면 그대로
	assert.equal(M.replacer(new Map())('abc'), 'abc');
});

it('replacer: wordStartOnly 면 기호로 시작하는 값은 경계 없이 찾는다', () => {
	const map = new Map([['$SECRET_A', '****']]);
	assert.equal(M.replacer(map, { ...M.WORD, wordStartOnly: true })('x$SECRET_A'), 'x****');
	assert.equal(M.replacer(map)('x$SECRET_A'), 'x$SECRET_A');
});

it('replacer: 직접 정한 경계 (access log: 포트는 떼고, 더 긴 숫자는 그대로)', () => {
	const r = M.replacer(new Map([['10.1.2.3', 'ip-1']]), { before: '[\\w.:]', after: '[\\w:]|\\.\\d' });
	assert.equal(r('10.1.2.3 - - "GET /" 10.1.2.3.4 x:10.1.2.3'), 'ip-1 - - "GET /" 10.1.2.3.4 x:10.1.2.3');
});

it('ipv4Like: 자릿값을 따지지 않고 넓게, 정규식 escape', () => {
	assert.deepEqual([...M.ipv4Like('a 10.1.2.3 b 999.1.1.1 c 1.2.3')].map((m) => m[0]), ['10.1.2.3', '999.1.1.1']);
	assert.equal(M.escapeRe('a.b*c(d)'), 'a\\.b\\*c\\(d\\)');
});
