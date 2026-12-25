import { it } from 'vitest';
// NMT 읽기(nmt.ts)를 지금 찍은 출력으로: tests/fixtures/nmt/make.sh 를 임시 폴더에서 다시 돌려 (JDK 11·17·21·25)
// direct buffer 64MiB 가 Other 로, 스레드 50개가 threads # 로, Java Heap reserved 가 MaxHeapSize (ZGC 빼고) 로 나오는지, 범주 합이 Total 과 맞는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseNmt, cat } from '../../src/lib/nmt.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 NMT 18개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-nmt-'));
	try {
		for (const f of ['make.sh', 'Load.java']) fs.copyFileSync(new URL(`../fixtures/nmt/${f}`, import.meta.url), path.join(w, f));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const read = (f) => fs.readFileSync(path.join(w, f), 'utf8');
		const files = fs.readdirSync(w).filter((f) => f.endsWith('.txt'));
		assert.equal(files.length, 18);
		for (const f of files) {
			const n = parseNmt(read(f));
			const flags = read(`${f.split('.')[0]}.flags`);
			assert.equal(detect(read(f))[0].slug, 'gclog', f);
			assert.equal(cat(n, 'Other').committed, 64 * 1024 ** 2, f);
			assert.ok(n.threads >= 50, f);
			if (!/UseZGC\s+=\s+true/.test(flags)) assert.equal(cat(n, 'Java Heap').reserved, +/MaxHeapSize\s+=\s+(\d+)/.exec(flags)[1], f);
			const unit = f.includes('-mb') ? 1024 ** 2 : 1024;
			assert.ok(Math.abs(n.categories.reduce((a, c) => a + c.committed, 0) - n.total.committed) <= n.categories.length * unit, f);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
