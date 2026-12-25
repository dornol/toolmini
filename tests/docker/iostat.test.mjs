import { it } from 'vitest';
// iostat -x 읽기(iostat.ts)를 지금 찍은 출력으로: tests/fixtures/iostat/make.sh 를 임시 폴더에서 다시 돌려 (sysstat 10.1~12.7)
// 보고 2개 중 마지막, 처리량 = 요청 수 × 요청 크기, 배포판마다 dd 쓰기가 잡히는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseIostat } from '../../src/lib/iostat.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 iostat 24개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-iostat-'));
	try {
		fs.copyFileSync(new URL('../fixtures/iostat/make.sh', import.meta.url), path.join(w, 'make.sh'));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const read = (f) => fs.readFileSync(path.join(w, f), 'utf8');
		const outs = fs.readdirSync(w).filter((f) => f.endsWith('.txt') && !f.endsWith('.ver.txt'));
		assert.equal(outs.length, 24);
		const wrote = new Set();
		for (const f of outs) {
			const s = parseIostat(read(f));
			assert.equal(detect(read(f))[0].target, 'iostat', f);
			assert.equal(s.reports, 2, f);
			for (const d of s.devices.filter((x) => x.ws >= 100)) {
				wrote.add(f.replace(/\.x[kmz]?\.txt$/, ''));
				const head = read(f).split('\n').filter((l) => /^Device/.test(l)).at(-1).trim().split(/\s+/);
				const row = read(f).split('\n').filter((l) => l.startsWith(d.name + ' ')).at(-1).trim().split(/\s+/);
				const k = head.indexOf('wareq-sz');
				if (k >= 0) assert.ok(Math.abs(d.wBps / d.ws / 1024 - +row[k]) / +row[k] < 0.05, `${f} ${d.name}`);
			}
		}
		assert.equal(wrote.size, 6, [...wrote].join());
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
