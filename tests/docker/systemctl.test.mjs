import { it } from 'vitest';
// systemctl status 읽기(systemctl.ts)를 지금 찍은 출력으로: tests/fixtures/systemctl/make.sh 를 임시 폴더에서 다시 돌려 (systemd 252~257)
// 상태·결과·종료 코드가 같은 순간의 systemctl show 와 같은지, 경우마다 알림이 하나 이상 (돌고 있는 ok·enabled 는 없음)
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseSystemctl, systemctlHints } from '../../src/lib/systemctl.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 systemctl status (배포판 넷)', () => {
	remake('systemctl', ['make.sh', 'units.sh'], ({ read, list }) => {
		const shows = list(/\.show\.txt$/);
		assert.equal(shows.length, 4 * 13);
		for (const f of shows) {
			const w = Object.fromEntries(read(f).trim().split('\n').map((l) => l.split('=')));
			const t = read(f.replace('.show.txt', '.txt'));
			const [u] = parseSystemctl(t).units;
			assert.deepEqual([u.active, u.sub, u.result ?? 'success', u.fileState], [w.ActiveState, w.SubState, w.Result, w.UnitFileState], f);
			if (w.ExecMainCode === '1') assert.equal(u.exit.status, +w.ExecMainStatus, f);
			assert.equal(detect(t)[0].target, 'svc', f);
			assert.equal(systemctlHints(parseSystemctl(t)).length === 0, /\.(ok|enabled)\.show/.test(f), f);
		}
		for (const f of list(/\.nope\.txt$/)) assert.deepEqual(parseSystemctl(read(f)).notFound, ['nope.service'], f);
	});
}, 1800000);
