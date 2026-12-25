import { it } from 'vitest';
// jcmd GC.heap_info 읽기(heapinfo.ts)를 지금 찍은 출력으로: tests/fixtures/heapinfo/make.sh 를 임시 폴더에서 다시 돌려 (부하는 ../jstat/Load.java)
// GC·최대 힙이 같은 JVM 의 VM.flags 와 같은지, 정상 부하는 Old 경고가 없는지, Old 경고는 계산한 비율이 85% 넘을 때만인지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseHeapInfo, oldGen, heapHints } from '../../src/lib/heapinfo.ts';
import { detect } from '../../src/lib/detect.ts';

const GC = { UseSerialGC: 'Serial', UseParallelGC: 'Parallel', UseG1GC: 'G1', UseShenandoahGC: 'Shenandoah', UseZGC: 'ZGC' };

it('지금 다시 찍은 GC.heap_info 32개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-heapinfo-'));
	try {
		fs.mkdirSync(path.join(w, 'heapinfo'));
		fs.mkdirSync(path.join(w, 'jstat'));
		fs.copyFileSync(new URL('../fixtures/heapinfo/make.sh', import.meta.url), path.join(w, 'heapinfo/make.sh'));
		fs.copyFileSync(new URL('../fixtures/jstat/Load.java', import.meta.url), path.join(w, 'jstat/Load.java'));
		execFileSync('sh', [path.join(w, 'heapinfo/make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const dir = path.join(w, 'heapinfo');
		const files = fs.readdirSync(dir).filter((f) => f.endsWith('.txt'));
		assert.equal(files.length, 32);
		for (const f of files) {
			const t = fs.readFileSync(path.join(dir, f), 'utf8');
			const flags = fs.readFileSync(path.join(dir, f.replace('.txt', '.flags')), 'utf8');
			assert.equal(detect(t)[0].slug, 'gclog', f);
			const h = parseHeapInfo(t);
			const gc = Object.entries(GC).find(([k]) => new RegExp(`\\b${k}\\s+=\\s+true`).test(flags))[1];
			assert.deepEqual([h.gc, h.max], [gc, +/MaxHeapSize\s+=\s+(\d+)/.exec(flags)[1]], f);
			const old = oldGen(h);
			const warned = heapHints(h).some((x) => x.level === 'warning' && /^Old 가 /.test(x.title));
			assert.equal(warned, !!old && old.used / old.reserved >= 0.85, f);
			if (!f.includes('-leak')) assert.ok(!warned, f);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
