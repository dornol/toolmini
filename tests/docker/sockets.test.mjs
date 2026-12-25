import { it } from 'vitest';
// 소켓 상태 읽기(sockets.ts)를 지금 찍은 출력으로: tests/fixtures/sockets/make.sh 를 임시 폴더에서 다시 돌려 (배포판 5가지)
// 127.0.0.1 의 상태별 수가 conns.py 가 만든 그대로인지, ss·netstat 이 같은 순간의 /proc/net/tcp 와 연결 하나하나까지 같은지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseSockets, parseSsSummary } from '../../src/lib/sockets.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 소켓 출력 24개', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-sockets-'));
	try {
		for (const f of ['make.sh', 'conns.py']) fs.copyFileSync(new URL(`../fixtures/sockets/${f}`, import.meta.url), path.join(w, f));
		execFileSync('sh', [path.join(w, 'make.sh')], { stdio: ['ignore', 'pipe', 'pipe'] });
		const read = (f) => fs.readFileSync(path.join(w, f), 'utf8');
		const files = fs.readdirSync(w).filter((f) => f.endsWith('.txt'));
		assert.equal(files.length, 24);
		const key = (c) => `${c.state} ${c.local}:${c.localPort} ${c.peer}:${c.peerPort ?? '*'}`;
		const local = (f) => parseSockets(read(f)).conns.filter((c) => c.local === '127.0.0.1');
		for (const f of files) {
			assert.equal(detect(read(f))[0].target, 'sockets', f);
			if (f.endsWith('.ss-s.txt')) {
				assert.ok(parseSsSummary(read(f)).estab >= 10, f);
				continue;
			}
			const c = {};
			for (const x of local(f)) c[x.state] = (c[x.state] ?? 0) + 1;
			assert.deepEqual(c, { LISTEN: 2, ESTABLISHED: 10, CLOSE_WAIT: 3, FIN_WAIT2: 3, TIME_WAIT: 4 }, f);
			if (!f.endsWith('.proc.txt')) assert.deepEqual(local(f).map(key).sort(), local(f.replace(/\.[\w-]+\.txt$/, '.proc.txt')).map(key).sort(), f);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 1800000);
