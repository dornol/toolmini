import { it } from 'vitest';
// /docker JVM 메모리 탭의 「java -XshowSettings:vm|system|all -version」 읽기. 정답: tests/fixtures/showsettings/make.sh 가 JDK 17·21·25 를
// 컨테이너 한도 다섯 가지로 띄워 찍은 출력과, 같은 한도의 -XX:+PrintFlagsFinal (MaxHeapSize·GC)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseShowSettings, isShowSettings, jvmSize, shownHeap, sameShown } from '../../src/lib/showsettings.ts';
import * as J from '../../src/lib/jvm.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/showsettings/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const [host, hostCpus] = read('host.txt').trim().split(' ').map(Number);
/** make.sh 의 한도: [메모리, CPU] (null = 제한 없음) */
const LIMITS = { 'mem1g-cpu1': [1024 ** 3, 1], 'mem2g-cpu2': [2 * 1024 ** 3, 2], mem512m: [512 * 1024 ** 2, null], cpu1_5: [null, 1.5], none: [null, null] };
const cases = fs.readdirSync(D).filter((f) => f.endsWith('.flags')).map((f) => /^(\d+)-(.+)\.flags$/.exec(f).slice(1));

it('fixture: JDK 17·21·25 × 한도 5가지 × vm·system·all', () => {
	assert.equal(cases.length, 15);
	for (const [jdk, name] of cases) for (const k of ['vm', 'system', 'all']) assert.match(read(`${jdk}-${name}.${k}.txt`), new RegExp(`openjdk version "${jdk}\\.`));
});

it('한도·JDK: system·all 의 Memory Limit·CPU Quota/Period 가 docker run 의 --memory·--cpus (1.5 CPU 는 Effective CPU Count 2 로 올림되어도 1.5)', () => {
	for (const [jdk, name] of cases) {
		const [mem, cpus] = LIMITS[name];
		for (const k of ['system', 'all']) {
			const s = parseShowSettings(read(`${jdk}-${name}.${k}.txt`));
			assert.deepEqual([s.memLimit, s.cpus, s.jdk, s.provider], [mem, cpus, +jdk, 'cgroupv2'], `${jdk}-${name}.${k}`);
			if (cpus === 1.5) assert.equal(s.effectiveCpus, 2);
		}
		// vm 만 찍으면 한도 줄이 없다 (undefined: 칸을 바꾸지 않음)
		assert.equal(parseShowSettings(read(`${jdk}-${name}.vm.txt`)).memLimit, undefined);
	}
});

it('최대 힙: 읽은 한도로 jvm.ts 가 계산한 MaxHeapSize·GC 가 실제 JVM 과 같고, 그것을 찍는 값으로 바꾸면 vm·all 의 Max. Heap Size 와 같다 (Serial 은 생존 공간을 빼 256M → 247.50M)', () => {
	let serial = 0;
	for (const [jdk, name] of cases) {
		const flags = read(`${jdk}-${name}.flags`);
		const maxHeap = +/MaxHeapSize\s+=\s+(\d+)/.exec(flags)[1];
		const gc = /UseSerialGC\s+=\s+true/.test(flags) ? 'Serial' : 'G1';
		const sys = parseShowSettings(read(`${jdk}-${name}.system.txt`));
		const e = J.ergonomics({ jdk: +jdk, mem: sys.memLimit ?? null, host, cpus: sys.cpus, hostCpus });
		assert.deepEqual([e.maxHeap, e.gc], [maxHeap, gc], `${jdk}-${name}`);
		for (const k of ['vm', 'all']) {
			const shown = parseShowSettings(read(`${jdk}-${name}.${k}.txt`)).maxHeapShown;
			assert.ok(sameShown(shown, shownHeap(maxHeap, gc)), `${jdk}-${name}.${k}: ${shown} vs ${shownHeap(maxHeap, gc)}`);
			// MaxHeapSize 그대로는 Serial 일 때 맞지 않는다 (이 차이를 설명하려고 shownHeap 이 있다)
			if (gc === 'Serial') assert.ok(!sameShown(shown, maxHeap), `${jdk}-${name}`);
		}
		if (gc === 'Serial') serial++;
	}
	assert.equal(serial, 6);
	assert.equal(shownHeap(256 * 2 ** 20, 'Serial'), 247.5 * 2 ** 20);
	assert.equal(shownHeap(128 * 2 ** 20, 'Serial'), 123.75 * 2 ** 20);
	assert.equal(shownHeap(512 * 2 ** 20, 'G1'), 512 * 2 ** 20);
});

it('크기·반올림: 2진 단위, 찍힌 소수 둘째 자리 안쪽은 같다고 본다', () => {
	assert.equal(jvmSize('1.00G'), 2 ** 30);
	assert.equal(jvmSize('247.50M'), 247.5 * 2 ** 20);
	assert.equal(jvmSize('0.00K'), 0);
	assert.equal(jvmSize('Unlimited'), null);
	assert.ok(sameShown(jvmSize('1.94G'), 1984 * 2 ** 20));
	assert.ok(!sameShown(jvmSize('1.94G'), 1900 * 2 ** 20));
	assert.ok(!sameShown(jvmSize('247.50M'), 248 * 2 ** 20));
	// 64K 로 내리지 않은 값(256M - 256M/30 = 247.47M)은 0.03M 차이라도 다르다: 찍힌 자리(0.01M)보다 크다
	assert.ok(!sameShown(jvmSize('247.50M'), 256 * 2 ** 20 - (256 * 2 ** 20) / 30));
});

it('알아보기·홈 감지: 45개 모두 /docker JVM 메모리 탭으로, 비슷한 글은 아니다', () => {
	let n = 0;
	for (const f of fs.readdirSync(D).filter((f) => /\.(vm|system|all)\.txt$/.test(f))) {
		assert.ok(isShowSettings(read(f)), f);
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['docker', 'jvm', 93], f);
		n++;
	}
	assert.equal(n, 45);
	assert.equal(isShowSettings('Operating System Metrics:\nfoo'), false);
	assert.equal(isShowSettings('VM settings are fine'), false);
});
