import { it } from 'vitest';
// verrange.ts (/version): node-semver 7.7·maven-artifact 3.9·Gradle 9 내부 VersionParser 가 낸 결과와 같은지
// (tests/fixtures/verrange: gen.mjs 가 cases.json, make.sh 가 ref-npm·ref-maven·ref-gradle.json, Docker 시험 verrange 가 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as V from '../../src/lib/verrange.ts';
import { cases } from '../fixtures/verrange/gen.mjs';

const FX = new URL('../fixtures/verrange/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));
const C = read('cases.json');
const pick = (x, npm) => [!!x.error, x.matched, x.best, npm ? x.normalized : 0];

it('cases.json 은 지금 코드의 결과', () => assert.deepEqual(C, JSON.parse(JSON.stringify(cases()))));

for (const s of ['npm', 'maven', 'gradle'])
	it(`${s}: 정렬과 범위마다 맞는 버전·가장 높은 버전이 실제 엔진과 같음`, () => {
		const R = read(`ref-${s}.json`);
		assert.deepEqual(s === 'npm' ? C.npm.sorted : C[s].sorted, R.sorted);
		assert.equal(C[s].ranges.length, R.ranges.length);
		C[s].ranges.forEach((x, i) => assert.deepEqual(pick(x, s === 'npm'), pick(R.ranges[i], s === 'npm'), x.range));
		if (s === 'maven') assert.deepEqual(C.maven.canonical, R.canonical);
		assert.ok(R.ranges.filter((r) => r.error).length >= (s === 'gradle' ? 0 : 4));
	});

it('npm: 범위 정리(validRange)와 프리릴리스 규칙', () => {
	assert.equal(V.parseNpmRange('^1.2.3').text, '>=1.2.3 <2.0.0-0');
	assert.equal(V.parseNpmRange('~0.2').text, '>=0.2.0 <0.3.0-0');
	assert.equal(V.parseNpmRange('1.2 - 2').text, '>=1.2.0 <3.0.0-0');
	assert.equal(V.parseNpmRange('').text, '*');
	const pre = V.parseSemver('1.2.4-rc.1');
	assert.equal(V.npmSatisfies(pre, V.parseNpmRange('^1.2.3')), false);
	assert.equal(V.npmSatisfies(pre, V.parseNpmRange('^1.2.3'), true), true);
	assert.equal(V.npmSatisfies(pre, V.parseNpmRange('>=1.2.4-rc.0')), true);
	assert.throws(() => V.parseNpmRange('>>1'), /알 수 없는 조각/);
	assert.equal(V.parseSemver('1.2'), null);
	assert.equal(V.parseSemver('01.2.3'), null);
});

it('설명·알림 (사람이 읽는 글)', () => {
	assert.deepEqual(V.matcher('npm', '^1.2.3 || 2.x').explain, ['1.2.3 이상, 2.0.0-0 미만', '2.0.0 이상, 3.0.0-0 미만']);
	assert.deepEqual(V.matcher('maven', '(,1.0],[1.2,)').explain, ['1.0 이하', '1.2 이상']);
	assert.match(V.matcher('maven', '1.0').notes[0], /권장 버전.*\[1\.0\]/);
	assert.deepEqual(V.matcher('maven', '[1.0]').explain, ['정확히 1.0']);
	assert.deepEqual(V.matcher('gradle', '[1.0,2.0)').explain, ['1.0 이상, 2.0 미만 (2.0-rc1 처럼 2.0 로 시작하는 버전도 뺌)']);
	assert.match(V.matcher('gradle', '1.1+').notes[0], /1\.10 과 1\.19 도|글자 앞부분만/);
	assert.match(V.matcher('gradle', '],1.1]').notes[0], /그 글자 그대로의 버전/);
	assert.match(V.matcher('gradle', '5.3.30').notes[0], /strictly/);
	assert.match(V.matcher('gradle', 'latest.release').notes[0], /메타데이터/);
	const r = V.evaluate('npm', '^1.0.0', ['1.0.0', 'abc', '1.5.0', '2.0.0']);
	assert.deepEqual([r.matched, r.best, r.invalid], [['1.0.0', '1.5.0'], '1.5.0', ['abc']]);
});
