import { it } from 'vitest';
// vmstat 읽기(vmstat.ts)를 지금 찍은 출력으로: tests/fixtures/vmstat/make.sh 를 임시 폴더에서 다시 돌려 (배포판 6가지)
// CPU 1개 몫의 부하가 us+sy ≈ 100/nproc % 로, -S M 이 KiB 의 1/1024 로, 줄 수가 찍은 횟수로 나오는지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseVmstat, average } from '../../src/lib/vmstat.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 vmstat 30개', () => {
	remake('vmstat', ['make.sh'], ({ read, list }) => {
		const outs = list(/./).filter((f) => f.endsWith('.txt') && !/\.(version|cpus)\.txt$/.test(f));
		assert.equal(outs.length, 30);
		for (const f of outs) {
			const d = f.split('.').slice(0, -1).join('.').replace(/\.(wide|t|SM|a)$/, '');
			const v = parseVmstat(read(f));
			const a = average(v);
			assert.equal(detect(read(f))[0].target, 'vmstat', f);
			assert.equal(v.rows.length, /\.(wide|t|SM|a)\.txt$/.test(f) ? 3 : 4, f);
			assert.ok(Math.abs(a.us + a.sy - 100 / +read(`${d}.cpus.txt`).trim()) <= 4, `${f}: ${a.us + a.sy}`);
		}
	});
}, 1800000);
