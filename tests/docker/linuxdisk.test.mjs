import { it } from 'vitest';
// df 읽기(linuxdisk.ts)를 지금 찍은 출력으로: tests/fixtures/df/make.sh 를 임시 폴더에서 다시 돌려 (GNU 4개·BusyBox 2개 배포판)
// 크기를 정한 tmpfs 세 곳이 statvfs 와 같은지, Use% 가 GNU 올림·BusyBox 반올림과 같은지, 찬 곳을 오류로 짚는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseDf, usePct, dfHints } from '../../src/lib/linuxdisk.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 df 36개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-df-'));
	try {
		fs.copyFileSync(new URL('../fixtures/df/make.sh', import.meta.url), path.join(w, 'make.sh'));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const read = (f) => fs.readFileSync(path.join(w, f), 'utf8');
		const files = fs.readdirSync(w).filter((f) => /\.df-/.test(f));
		assert.equal(files.length, 36);
		for (const f of files) {
			const d = parseDf(read(f));
			assert.equal(detect(read(f))[0].target, 'disk', f);
			const st = Object.fromEntries(read(f.split('.df-')[0] + '.statfs.txt').trim().split('\n').map((l) => { const [n, bs, b, fr, a, c, ff] = l.split(' ').map((x, i) => (i ? +x : x)); return [n, d.kind === 'inodes' ? [c, c - ff, ff] : [bs * b, bs * (b - fr), bs * a]]; }));
			const exact = /df-(B1|i)\./.test(f);
			for (const m of ['/full', '/inodes', '/half']) {
				const r = d.rows.find((x) => x.mount === m);
				if (exact) assert.deepEqual([r.size, r.used, r.avail], st[m], `${f} ${m}`);
			}
			if (!d.human) for (const r of d.rows) if (r.pct !== null) assert.equal(r.pct, usePct(r.used, r.avail, /^(alpine|busybox)/.test(f) ? 'busybox' : 'gnu'), `${f} ${r.mount}`);
			assert.equal(dfHints(d).filter((x) => x.level === 'error').length, 1, f);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
