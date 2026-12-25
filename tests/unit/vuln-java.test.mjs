import { it } from 'vitest';
// /vuln 의 Java 버전 비교 (vuln.ts: javaVersion·bitnamiCmp·Java 8 의 두 표기).
// 정답: tests/fixtures/vuln/java/make.mjs 가 OSV 서버에 Bitnami java 의 버전마다 물어 받은, 걸린다고 돌려준 취약점 id 와 그 기록
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as V from '../../src/lib/vuln.ts';

it('Java 버전 표기 정리', () => {
	const cases = { '1.8.0_392': '8.0.392', '8u392': '8.0.392', '8u392-b08': '8.0.392', '1.8.0_051': '8.0.51', '21.0.13.1': '21.0.13', '21.0.2+13-LTS': '21.0.2', '17.0.21+7': '17.0.21', '11.0.33': '11.0.33', 21: '21', '25.0.5.1+2-LTS': '25.0.5', v17: '17' };
	for (const [a, b] of Object.entries(cases)) assert.equal(V.javaVersion(a), b, a);
	// 손으로 적은 줄도 같은 길: 안내에 물은 버전과 입력
	const tg = V.parseInput('java 1.8.0_392').targets[0];
	assert.equal(tg.version, '8.0.392');
	assert.match(tg.product.note, /물은 버전: 8\.0\.392 \(입력 1\.8\.0_392\)$/);
	assert.equal(V.parseInput('java 21.0.5').targets[0].product.note.includes('물은 버전'), false);
});

it('Bitnami 비교는 SEMVER: 「-1115-0」 꼬리는 프리릴리스라 그 버전보다 작다', () => {
	const c = V.bitnamiCmp;
	assert.ok(c('21.0.13', '21.0.13-1115-0') > 0);
	assert.ok(c('21.0.13-25-0', '21.0.13-35-0') < 0);
	assert.ok(c('21.0.13-35-0', '21.0.13-1115-0') < 0);
	assert.ok(c('21.0.13-9-0', '21.0.13-10-0') < 0, '꼬리도 숫자로');
	assert.equal(c('21.0.13-11-0', '21.0.13-11-0'), 0);
	assert.ok(c('21.0.14-1-0', '21.0.13') > 0);
	assert.ok(c('9.0.107', '9.0.99') > 0);
	assert.equal(V.cmpFor('Bitnami'), V.bitnamiCmp);
});

it('OSV 서버와 같은 것을 고른다: Bitnami java 13개 버전 (Java 8 은 두 표기, 마지막 CPU 버전은 0건)', () => {
	const J = new URL('../fixtures/vuln/java/', import.meta.url);
	const { answers } = JSON.parse(fs.readFileSync(new URL('answers.json', J), 'utf8'));
	const records = JSON.parse(fs.readFileSync(new URL('records.json', J), 'utf8'));
	const pk = [{ ecosystem: 'Bitnami', name: 'java' }];
	assert.equal(Object.keys(answers).length, 13);
	for (const [v, ids] of Object.entries(answers)) {
		const mine = records.filter((r) => V.fixFor(r, pk, v).affected).map((r) => r.id).sort();
		assert.deepEqual(mine, ids, v);
	}
	assert.ok(answers['8.0.392'].length > 100 && answers['1.8.392'].length >= 1, '두 표기 모두 걸리는 것이 있다');
	// 사용자가 적는 Java 8 표기 셋 모두: 두 질의의 합
	const union = new Set([...answers['8.0.392'], ...answers['1.8.392']]);
	for (const s of ['java 1.8.0_392', 'java 8u392', 'java 8.0.392']) {
		const tg = V.parseInput(s).targets[0];
		assert.equal(V.findings(tg, records).length, new Set(records.filter((r) => union.has(r.id)).map((r) => r.aliases.find((a) => a.startsWith('CVE-')) ?? r.id)).size, s);
	}
	// 고친 버전은 8.0.N 표기로만 (1.8.N 으로 물은 것도)
	const fixed = V.findings(V.parseInput('java 8u392').targets[0], records).map((f) => f.fixed).filter(Boolean);
	assert.ok(fixed.length && fixed.every((x) => /^8\.0\.\d+$/.test(x)), fixed.filter((x) => !/^8\.0\./.test(x)).join());
	// 21.0.13.1 은 21.0.13 으로 물어 0건 (예전에는 네 자리를 그대로 물어 이미 고쳐진 것 2건이 걸렸다)
	assert.equal(V.findings(V.parseInput('java 21.0.13.1').targets[0], records).length, 0);
});
