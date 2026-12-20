import { it } from 'vitest';
// jvm.ts (컨테이너 JVM 메모리) 단위 테스트: ../fixtures/jvm-mem 의 실측값과 비교한다
// ergo.txt: eclipse-temurin 17·21·25 를 --memory·--cpus·옵션별로 띄워 -XX:+PrintFlagsFinal 로 본 값 (make-ergo.sh)
// paketo.txt: Paketo libjvm 의 실제 메모리 계산기 결과 (make-paketo.sh)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as J from '../../src/lib/jvm.ts';
import { ergoRow } from '../fixtures/jvm-mem/ergo-row.mjs';

const read = (f) => fs.readFileSync(new URL(`../fixtures/jvm-mem/${f}`, import.meta.url), 'utf8').trim().split('\n');

it('HotSpot ergonomics: JDK 17·21·25 × 메모리·CPU 제한 × 옵션 123가지가 실측과 같다 (최대·초기 힙, GC, compressed oops, CPU 수)', () => {
	const lines = read('ergo.txt');
	const [host, hostCpus] = lines[0].replace('# host ', '').split(' ').map(Number);
	for (const l of lines.slice(1)) {
		const r = ergoRow(l, host, hostCpus);
		assert.equal(r.got, r.want, r.tag);
	}
	assert.ok(lines.length > 120);
});

it('G1 영역 크기는 힙/2048 을 2의 거듭제곱으로 올림한다 (7 GiB 힙 → 4 MiB 영역, 내림이면 2 MiB)', () => {
	const r = J.ergonomics({ jdk: 21, mem: null, host: 8319172608, cpus: null, hostCpus: 12, maxRamPct: 90 });
	assert.equal(r.maxHeap, 7491026944);
	assert.equal(r.maxHeap % (4 * J.Mi), 0);
});

it('Paketo 메모리 계산기: libjvm 실제 계산기와 JAVA_TOOL_OPTIONS 가 글자까지 같고, 실패하는 경우와 필요한 양도 같다', () => {
	const lines = read('paketo.txt').filter((l) => !l.startsWith('#'));
	for (const l of lines) {
		const [mem, th, hr, lc, jc, ac, adj, opts, want] = l.split('|');
		const r = J.paketo({ total: mem === '-' ? null : Number(mem), threads: Number(th), headroom: Number(hr), loadedClasses: lc === '-' ? null : Number(lc), jvmClasses: Number(jc), appClasses: Number(ac), adjustment: adj, opts });
		if (want.startsWith('ERR')) {
			assert.equal(r.ok, false, l);
			// 실제 메시지: "fixed memory regions require 568860K ..." / "all memory regions require 2666012K ..."
			const m = /(fixed|all) memory regions require (\S+)/.exec(want);
			assert.ok(m, want);
			assert.match(r.error, m[1] === 'fixed' ? /^고정 영역/ : /^모든 영역/, l);
			assert.ok(r.error.includes(`(${m[2]})`), `${r.error} / ${m[2]}`);
		} else {
			assert.equal(r.ok, true, l);
			assert.equal(r.javaToolOptions, want, l);
		}
	}
	assert.equal(lines.length, 17);
});
