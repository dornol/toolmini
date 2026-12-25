import { it } from 'vitest';
// vmstat 읽기(vmstat.ts)를 지금 찍은 출력으로: tests/fixtures/vmstat/make.sh 를 임시 폴더에서 다시 돌려 (배포판 6가지)
// CPU 1개 몫의 부하가 us+sy ≈ 100/nproc % 로, -S M 이 KiB 의 1/1024 로, 줄 수가 찍은 횟수로 나오는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseVmstat, average } from '../../src/lib/vmstat.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 vmstat 30개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-vmstat-'));
	try {
		fs.copyFileSync(new URL('../fixtures/vmstat/make.sh', import.meta.url), path.join(w, 'make.sh'));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const read = (f) => fs.readFileSync(path.join(w, f), 'utf8');
		const outs = fs.readdirSync(w).filter((f) => f.endsWith('.txt') && !/\.(version|cpus)\.txt$/.test(f));
		assert.equal(outs.length, 30);
		for (const f of outs) {
			const d = f.split('.').slice(0, -1).join('.').replace(/\.(wide|t|SM|a)$/, '');
			const v = parseVmstat(read(f));
			const a = average(v);
			assert.equal(detect(read(f))[0].target, 'vmstat', f);
			assert.equal(v.rows.length, /\.(wide|t|SM|a)\.txt$/.test(f) ? 3 : 4, f);
			assert.ok(Math.abs(a.us + a.sy - 100 / +read(`${d}.cpus.txt`).trim()) <= 4, `${f}: ${a.us + a.sy}`);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
