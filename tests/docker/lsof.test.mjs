import { it } from 'vitest';
// 열린 파일 읽기(lsof.ts)를 지금 찍은 출력으로: tests/fixtures/lsof/make.sh 를 임시 폴더에서 다시 돌려 (배포판 넷)
// lsof 네 가지와 /proc/<pid>/fd 가 /proc 의 readlink·stat 으로 센 답과 같은지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseLsof, summarize, lsofHints } from '../../src/lib/lsof.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 lsof (배포판 넷)', () => {
	remake('lsof', ['make.sh', 'fds.py'], ({ read, list }) => {
		const answers = list(/\.answer\.txt$/);
		assert.equal(answers.length, 4);
		for (const af of answers) {
			const d = af.replace('.answer.txt', '');
			const a = Object.fromEntries(read(af).trim().split('\n').filter((l) => !l.startsWith('deleted')).map((l) => l.split(' ')).map(([k, v]) => [k, +v]));
			const deleted = read(af).split('\n').filter((l) => l.startsWith('deleted')).map((l) => l.split(' ')[3]);
			for (const kind of ['lsof-p', 'lsof-nP', 'lsof-all', 'proc-fd']) {
				const t = read(`${d}.${kind}.txt`);
				const ps = summarize(parseLsof(t));
				const p = kind === 'proc-fd' ? ps[0] : ps.find((x) => x.pid === a.pid);
				assert.deepEqual([p.fds, p.same[0], p.byType.socket, p.byType.pipe, p.deleted.map((f) => f.name)], [a.fds, ['/data/app.log', a['app.log']], a.sockets, a.pipes, deleted], `${d} ${kind}`);
				assert.equal(detect(t)[0].target, 'lsof', `${d} ${kind}`);
				assert.equal(lsofHints(parseLsof(t)).length, 2, `${d} ${kind}`);
			}
		}
	});
}, 1800000);
