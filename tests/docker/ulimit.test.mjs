import { it } from 'vitest';
// ulimit 읽기(ulimit.ts)를 지금 찍은 출력으로: tests/fixtures/ulimit/make.sh 를 임시 폴더에서 다시 돌려 (bash 3개·dash·busybox·zsh, JDK 17·21)
// 셸의 -a·-aH 를 바이트로 바꾸면 /proc/self/limits 와 같은지, JVM 이 열린 파일 소프트 한도를 하드까지 올리는지 (-XX:-MaxFDLimit 이면 안 올림)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseLimits } from '../../src/lib/ulimit.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 ulimit·/proc/limits 22개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-ulimit-'));
	try {
		fs.copyFileSync(new URL('../fixtures/ulimit/make.sh', import.meta.url), path.join(w, 'make.sh'));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const read = (f) => fs.readFileSync(path.join(w, f), 'utf8');
		assert.equal(fs.readdirSync(w).filter((f) => f.endsWith('.txt')).length, 22);
		for (const sh of ['bash-4.2', 'bash-5.0', 'bash-5.2', 'dash', 'busybox-ash', 'zsh']) {
			const p = parseLimits(read(`${sh}.limits.txt`));
			const a = parseLimits(read(`${sh}.ulimit-a.txt`));
			const h = parseLimits(read(`${sh}.ulimit-aH.txt`), true);
			assert.equal(detect(read(`${sh}.ulimit-a.txt`))[0].target, 'limits', sh);
			for (const k of Object.keys(a.soft)) if (k in p.soft) assert.equal(a.soft[k], p.soft[k], `${sh} ${k}`);
			for (const k of Object.keys(h.hard)) if (k in p.hard) assert.equal(h.hard[k], p.hard[k], `${sh} ${k}`);
		}
		for (const v of [17, 21]) {
			assert.equal(parseLimits(read(`java-${v}-maxfd-on.limits.txt`)).soft.nofile, 4096, `JDK ${v}`);
			assert.equal(parseLimits(read(`java-${v}-maxfd-off.limits.txt`)).soft.nofile, 1024, `JDK ${v}`);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
