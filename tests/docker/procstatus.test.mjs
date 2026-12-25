import { it } from 'vitest';
// 프로세스 상세 읽기(procstatus.ts)를 지금 찍은 출력으로: tests/fixtures/procstatus/make.sh 를 임시 폴더에서 다시 돌려
// Threads·CPU 수가 같은 순간의 /proc/<pid>/task · nproc 과 같고, CPU 하나에 묶인 JVM 이 SerialGC 를 고르고, 좀비를 짚는지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseProcStatus, procStatusHints } from '../../src/lib/procstatus.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 /proc/<pid>/status (스레드 500개 JVM · 한가한 JVM · 좀비)', () => {
	remake('procstatus', ['make.sh'], ({ read, list }) => {
		assert.equal(list(/\.answer\.txt$/).length, 3);
		for (const c of ['threads', 'idle', 'zombie']) {
			const t = read(`${c}.status.txt`);
			const p = parseProcStatus(t);
			const a = Object.fromEntries(read(`${c}.answer.txt`).trim().split('\n').map((l) => l.split(' ').slice(1)));
			assert.deepEqual([p.threads, p.cpus], [+a.tasks, +a.nproc], c);
			assert.equal(detect(t)[0].target, 'procstatus', c);
		}
		assert.deepEqual(procStatusHints(parseProcStatus(read('threads.status.txt'))).map((h) => h.title).at(-1), 'CPU 하나에 묶임 (Cpus_allowed_list 0)');
		assert.match(read('threads.gc.txt'), /UseSerialGC\s+= true/);
		assert.match(procStatusHints(parseProcStatus(read('zombie.status.txt')))[0].title, /^좀비 프로세스/);
		assert.equal(procStatusHints(parseProcStatus(read('idle.status.txt')))[0].title, '눈에 띄는 문제 없음');
	});
}, 1800000);
