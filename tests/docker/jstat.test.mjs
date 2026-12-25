import { it } from 'vitest';
// jstat 읽기(jstat.ts)를 지금 찍은 출력으로: tests/fixtures/jstat/make.sh 를 임시 폴더에서 다시 돌려
// (JDK 8·17·21·25 × Serial·Parallel·G1 × 누수·정상) 누수 부하만 「Full GC 를 해도 Old 가 찬 채」 로 짚는지, 횟수가 표와 같은지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseJstat, summarize } from '../../src/lib/jstat.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 jstat -gcutil -t · -gc 48개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-jstat-'));
	try {
		for (const f of ['make.sh', 'Load.java']) fs.copyFileSync(new URL(`../fixtures/jstat/${f}`, import.meta.url), path.join(w, f));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const files = fs.readdirSync(w).filter((f) => /\.(gc|gcutil)\.txt$/.test(f));
		assert.equal(files.length, 48);
		for (const f of files) {
			const text = fs.readFileSync(path.join(w, f), 'utf8');
			assert.equal(detect(text)[0].slug, 'gclog', f);
			const j = parseJstat(text);
			assert.ok(j.rows.length >= 20, f);
			const s = summarize(j);
			const [a, b] = [j.rows[0], j.rows.at(-1)];
			assert.deepEqual([s.young, s.full], [b.YGC - a.YGC, b.FGC - a.FGC], f);
			if (f.includes('-leak.')) assert.equal(s.hints[0].level, 'error', `${f}: ${s.hints[0]?.title}`);
			// 정상 부하: 누수 판정(Old·Full GC)은 없어야 한다. GC 시간 비율 알림은 기계 속도에 달려(이 맥에서도 JDK 8 은 7~8%) 느린 CI 러너에서 10% 를 넘을 수 있어 보지 않는다
			else assert.ok(!s.hints.some((h) => /Old|Full GC/.test(h.title)), `${f}: ${s.hints.map((h) => h.title)}`);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
