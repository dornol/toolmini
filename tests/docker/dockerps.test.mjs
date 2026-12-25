import { it } from 'vitest';
// 컨테이너 상태 읽기(dockerps.ts)를 지금 만든 컨테이너로: tests/fixtures/dockerps/make.sh 를 임시 폴더에서 다시 돌려
// docker ps 세 형식과 docker inspect 가 inspect 로 확인한 답(상태·종료 코드·OOMKilled)과 같은지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseDockerPs, psHints } from '../../src/lib/dockerps.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 만든 컨테이너 열넷', () => {
	remake('dockerps', ['make.sh'], ({ read }) => {
		const answers = read('answers.txt').trim().split('\n').map((l) => l.split(' '));
		assert.equal(answers.length, 14);
		const codes = Object.fromEntries(answers.map(([n, , c]) => [n, +c]));
		assert.deepEqual([codes['tm-oom137'], codes['tm-segv139'], codes['tm-term143'], codes['tm-cmd127'], codes['tm-perm126']], [137, 139, 143, 127, 126]);
		for (const f of ['inspect.json', 'ps.txt', 'ps-names.txt', 'ps-json.txt']) {
			const p = parseDockerPs(read(f));
			const by = Object.fromEntries(p.containers.map((c) => [c.name, c]));
			for (const [n, state, code, oom] of answers) {
				assert.equal(by[n].state, state, `${f} ${n}`);
				if (f === 'inspect.json') assert.deepEqual([by[n].exitCode, by[n].oomKilled], [+code, oom === 'true'], n);
				else if (state === 'exited') assert.equal(by[n].exitCode, +code, `${f} ${n}`);
			}
			assert.equal(detect(read(f))[0].target, 'ps', f);
			assert.ok(psHints(p).some((h) => h.title.startsWith(f === 'inspect.json' ? 'tm-oom137: 메모리 한도' : 'tm-oom137: SIGKILL')), f);
		}
	});
}, 900000);
