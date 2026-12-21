import { it } from 'vitest';
// histo.ts 단위 테스트. tests/fixtures/histo 는 make.sh 가 Leak.java(세션·이벤트를 static 컬렉션에 쌓기만 함)를 돌리며
// JDK 8 jmap·JDK 21 jcmd·JDK 25 jmap 으로 뜬 실제 히스토그램.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHistos, compare, inspect, prettyClass, kindOf, fmtBytes } from '../../src/lib/histo.ts';
const F = new URL('../fixtures/histo/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(F + f, 'utf8');
const LEAK = 'demo.shop.Leak$Session';

it('읽기: jmap(JDK 8)·jcmd(모듈 열)·jmap(JDK 25), 명령·PID·합계', () => {
	const [j8] = parseHistos(read('j8-histo-3.txt'));
	assert.equal(j8.rows[0].cls, '[B');
	assert.deepEqual([j8.live, j8.jdk9, j8.pid], [true, false, '12345']);
	const [j21] = parseHistos(read('j21-jcmd-3.txt'), '뒤');
	assert.equal(j21.label, '뒤');
	assert.deepEqual([j21.jdk9, j21.pid], [true, '12345']);
	assert.ok(j21.rows.find((r) => r.cls === LEAK && r.count === 80000));
	assert.equal(j21.total.bytes, j21.rows.reduce((a, r) => a + r.bytes, 0));
	const [j25] = parseHistos(read('j25-jmap-3.txt'));
	assert.ok(j25.rows.length > 100);
});

it('이어 붙인 히스토그램을 나눔', () => {
	const s = parseHistos(read('j8-histo-1.txt') + '\n' + read('j8-histo-2.txt') + read('j8-histo-3.txt'), 'h');
	assert.deepEqual(s.map((x) => x.label), ['h #1', 'h #2', 'h #3']);
	// 머리 줄 없이 표만 이어 붙여도 1번으로 다시 시작하면 나눈다
	const bare = (f) => read(f).split('\n').filter((l) => /^\s+\d+:/.test(l)).join('\n');
	assert.equal(parseHistos(bare('j8-histo-1.txt') + '\n' + bare('j8-histo-3.txt')).length, 2);
});

it('비교: 매번 늘어난 앱 클래스와 함께 늘어난 묶음(HashMap$Node·큐 노드)', () => {
	const snaps = ['j8-histo-1.txt', 'j8-histo-2.txt', 'j8-histo-3.txt'].flatMap((f) => parseHistos(read(f), f));
	const c = compare(snaps);
	const leak = c.deltas.find((d) => d.cls === LEAK);
	assert.deepEqual([leak.counts, leak.steady, leak.kind], [[0, 40000, 80000], true, 'app']);
	assert.match(c.findings.map((f) => f.title).join('|'), /매번 늘어난 애플리케이션·라이브러리 클래스 2개/);
	const cl = c.clusters[0];
	assert.equal(cl.members[0].kind, 'app');
	const names = cl.members.map((m) => m.cls);
	assert.ok(names.includes('java.util.HashMap$Node') && names.includes('java.util.concurrent.ConcurrentLinkedQueue$Node'));
	assert.match(c.findings.flatMap((f) => f.causes).join(' '), /HashMap\$Node·ConcurrentLinkedQueue\$Node 가 매번 같은 수로/);
	assert.ok(c.findings.some((f) => f.checks.some((k) => /jcmd 12345 GC\.heap_dump/.test(k.cmd))));
});

it('같은 것끼리 비교하면 늘어난 것이 없음', () => {
	const s = parseHistos(read('j21-jcmd-3.txt'));
	const c = compare([s[0], s[0]]);
	assert.equal(c.clusters.length, 0);
	assert.ok(c.findings.some((f) => f.level === 'success'));
});

it('하나만 볼 때: byte[] 비중·쌓인 큐·앱 클래스', () => {
	const f = inspect(parseHistos(read('j21-jcmd-3.txt'))[0]);
	const t = f.map((x) => x.title).join(' | ');
	assert.match(t, /byte\[\] 가 힙의/);
	assert.match(t, /ConcurrentLinkedQueue\$Node 80,001개/);
	assert.match(t, /애플리케이션 클래스 2개/);
});

it('클래스 이름 풀이', () => {
	assert.equal(prettyClass('[B'), 'byte[]');
	assert.equal(prettyClass('[[I'), 'int[][]');
	assert.equal(prettyClass('[Ljava.lang.Object;'), 'java.lang.Object[]');
	assert.equal(kindOf('java.util.HashMap$Node'), 'jdk');
	assert.equal(kindOf('org.hibernate.engine.spi.EntityEntry'), 'lib');
	assert.equal(kindOf('demo.shop.Leak$Session'), 'app');
	assert.equal(kindOf('[B'), 'array');
	assert.equal(fmtBytes(1536), '1.5KB');
});

// tests/fixtures/histo/scenarios: Scenarios.java 를 JDK 21 에서 돌려 뜬 히스토그램 (scenarios.sh·Docker 시험 histo-scenarios 가 만듦)
const scen = (k) => compare([1, 2, 3, 4].flatMap((n) => parseHistos(read(`scenarios/${k}-${n}.txt`), `#${n}`)));
const text = (c) => c.findings.map((f) => `[${f.level}] ${f.title} ${f.causes.join(' ')}`).join('\n');

it('시나리오: 누수 없는 앱은 문제없음, 쓰레기 섞인(live 아닌) 히스토그램은 단정하지 않음', () => {
	const s = scen('steady-live');
	assert.deepEqual(s.findings.map((f) => f.level), ['info', 'success']);
	const all = scen('steady-all');
	assert.ok(!all.findings.some((f) => f.level === 'warning'), text(all));
	assert.doesNotMatch(text(all), /넣고 빼지 않는/);
	assert.match(text(all), /오르내립니다\. live 가 아닌 히스토그램/);
});

it('시나리오: 캐시를 한 번 채우고 멈춘 앱은 누수로 보지 않음 (예전에는 "매번 늘었다"·"넣고 빼지 않는" 으로 단정)', () => {
	const t = text(scen('plateau-live'));
	assert.doesNotMatch(t, /\[warning\]/);
	assert.doesNotMatch(t, /넣고 빼지 않는/);
	assert.match(t, /\(첫 구간에만\).*처음 구간에만 늘고 그 뒤로는 그대로/);
});

it('시나리오: JDK 타입만 쌓이는 누수(Map<String, byte[]>)와 리스너 목록 누수를 짚음 (예전에는 JDK 타입만이면 묶음을 버림)', () => {
	const j = scen('jdkleak-live');
	assert.match(text(j), /\[warning\] 약 60,0\d\d개씩 함께 늘어난 묶음: java\.util\.HashMap\$Node.*매번 같은 수로 늘었습니다.*JDK 타입/);
	const l = scen('listener-live');
	assert.match(text(l), /\[warning\] 매번 늘어난 애플리케이션·라이브러리 클래스 1개/);
	assert.ok(l.findings.some((f) => f.facts.some((x) => x.startsWith('demo.shop.Scenarios$PriceListener: 0 → 20,000 → 40,000 → 60,000개'))));
});
