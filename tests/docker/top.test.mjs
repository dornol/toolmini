import { it } from 'vitest';
// top -b 읽기(top.ts)를 지금 찍은 출력으로: tests/fixtures/top/make.sh 를 임시 폴더에서 다시 돌려 (procps 5가지 + busybox)
// 작업·좀비 수가 같은 순간의 ps 와, yes 의 %CPU 가 procps 는 100 언저리·busybox 는 100/nproc 언저리인지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseTop } from '../../src/lib/top.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 top 12개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-top-'));
	try {
		fs.copyFileSync(new URL('../fixtures/top/make.sh', import.meta.url), path.join(w, 'make.sh'));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const read = (f) => fs.readFileSync(path.join(w, f), 'utf8');
		const outs = fs.readdirSync(w).filter((f) => f.endsWith('.txt') && !f.endsWith('.ps.txt'));
		assert.equal(outs.length, 12);
		for (const f of outs) {
			const p = read(f.replace(/(\.2)?\.txt$/, '.ps.txt'));
			const rows = p.split('\n').filter((l) => /^\s*\d+ /.test(l));
			const t = parseTop(read(f));
			assert.equal(detect(read(f))[0].target, 'top', f);
			assert.equal(t.tasks.total, rows.length, f);
			assert.equal(t.tasks.zombie, rows.filter((l) => / Z/.test(l)).length, f);
			const want = f.startsWith('busybox') ? 100 / +/^nproc (\d+)/m.exec(p)[1] : 100;
			for (const y of t.procs.filter((x) => x.command.split(' ')[0] === 'yes')) assert.ok(Math.abs(y.cpu - want) <= (f.startsWith('busybox') ? 4 : 15), `${f}: ${y.cpu}`);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
