import { it } from 'vitest';
// OOM killer 로그 읽기(oomkill.ts)를 지금 일으킨 OOM 으로: tests/fixtures/oomkill/make.sh 를 임시 폴더에서 다시 돌려
// 커널이 죽인 넷은 docker inspect 의 한도·죽어야 하는 프로세스와 같고, -Xmx 없는 Java 는 블록 없이 OutOfMemoryError 로 끝나는지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseOomKill, oomHints } from '../../src/lib/oomkill.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 일으킨 OOM 다섯 경우', () => {
	remake('oomkill', ['make.sh', 'Hog.java'], ({ read, list }) => {
		const cases = list(/\.state\.txt$/).map((f) => f.replace('.state.txt', ''));
		assert.deepEqual(cases, ['java-default', 'java-xmx', 'multi', 'swap', 'tail']);
		for (const c of cases) {
			const st = Object.fromEntries(read(`${c}.state.txt`).trim().split('\n').map((l) => [l.split(' ')[0], l.slice(l.indexOf(' ') + 1)]));
			for (const kind of ['dmesg', 'dmesg-T']) {
				const t = read(`${c}.${kind}.txt`);
				const ev = parseOomKill(t);
				if (st.OOMKilled !== 'true') {
					assert.deepEqual([c, st.ExitCode, ev.length], ['java-default', '1', 0]);
					continue;
				}
				assert.equal(st.ExitCode, '137', c);
				assert.equal(ev.length, 1, c);
				assert.deepEqual([ev[0].victim.name, ev[0].memory.limit, ev[0].swap.limit, ev[0].constraint], [st.Victim, +st.Memory, +st.MemorySwap - +st.Memory, 'CONSTRAINT_MEMCG'], c);
				assert.equal(oomHints(ev)[0].level, 'error', c);
				assert.equal(detect(t)[0].target, 'oom', c);
			}
		}
	});
}, 1800000);
