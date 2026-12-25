import { it } from 'vitest';
// 컨테이너 한도 읽기(cgroup.ts)를 지금 찍은 출력으로: tests/fixtures/cgroup/make.sh 를 임시 폴더에서 다시 돌려
// 한도를 건 컨테이너에서 일으킨 쓰로틀링·OOM kill·fork 실패가 알림으로 나오고, JVM 기본값(힙·CPU·GC)이 그때 JVM 이 고른 것과 같은지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseCgroup, summarize, cgroupHints, jvmDefaults, pressures } from '../../src/lib/cgroup.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 /sys/fs/cgroup (쓰로틀링 · OOM · pids · 한도 없음 · JVM 둘)', () => {
	remake('cgroup', ['make.sh'], ({ read, list }) => {
		assert.equal(list(/\.answer\.txt$/).length, 7);
		const g = (c) => parseCgroup(read(`${c}.grep.txt`));
		const first = (c) => cgroupHints(g(c))[0].title;
		for (const c of ['throttle', 'oom', 'pids', 'clean', 'nolimit', 'java', 'java-big']) assert.equal(detect(read(`${c}.grep.txt`))[0].target, 'cgroup', c);
		assert.match(first('throttle'), /^CPU 쓰로틀링 \d+%/);
		// 압력은 그때의 평균이라 값의 문턱은 저장한 정답으로만 시험하고, 여기서는 세 자원과 호스트 셋이 읽히는지
		assert.deepEqual(pressures(g('throttle')).map((p) => p.file), ['cpu.pressure', 'memory.pressure', 'io.pressure']);
		assert.ok(pressures(g('throttle'))[0].some[0] > 0);
		assert.equal(pressures(parseCgroup(read('clean.proc-pressure.txt'))).filter((p) => p.host).length, 3);
		assert.equal(first('oom'), 'OOM 으로 1번 죽음 (메모리 한도 64 MiB)');
		const failed = /answer failed (\d+)/.exec(read('pids.answer.txt'))[1];
		assert.ok(+failed > 0);
		assert.equal(first('pids'), `프로세스·스레드 한도에 ${failed}번 막힘 (pids.max 40)`);
		assert.equal(first('nolimit'), '메모리 한도 없음 (memory.max max)');
		for (const c of ['java', 'java-big']) {
			const a = read(`${c}.answer.txt`);
			const j = jvmDefaults(summarize(g(c)));
			assert.equal(j.heap, +/MaxHeapSize\s+= (\d+)/.exec(a)[1], c);
			assert.equal(j.cpus, +/Effective CPU Count: (\d+)/.exec(a)[1], c);
			assert.equal(j.gc, /UseSerialGC\s+= true/.test(a) ? 'SerialGC' : /UseG1GC\s+= true/.test(a) ? 'G1GC' : '?', c);
		}
	});
}, 1800000);
