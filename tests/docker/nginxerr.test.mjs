import { it } from 'vitest';
// nginx 오류 로그 읽기(nginxerr.ts)를 지금 일으킨 오류로: tests/fixtures/nginxerr/make.sh 를 임시 폴더에서 다시 돌려 (nginx 판 다섯)
// 경로마다 마지막 풀이의 응답 코드가 curl 이 받은 것과 같은지, nginx -t 다섯 경우가 알림 하나씩인지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseNginxError, nginxHints, pathOf, KINDS } from '../../src/lib/nginxerr.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 일으킨 nginx 오류 (판 다섯)', () => {
	remake('nginxerr', ['make.sh', 'app.conf'], ({ read, list }) => {
		const vers = list(/\.answer\.txt$/).map((f) => f.replace('.answer.txt', ''));
		assert.equal(vers.length, 5);
		const status = Object.fromEntries(KINDS.map((k) => [k.id, k.status]));
		for (const v of vers) {
			const evs = parseNginxError(read(`${v}.error.txt`));
			for (const [path, code] of read(`${v}.answer.txt`).trim().split('\n').map((l) => l.split(' '))) {
				if (code === '200') continue;
				const mine = evs.filter((e) => pathOf(e) === path && e.kind && e.kind !== 'disabled');
				assert.equal(String(status[mine[mine.length - 1]?.kind]), code, `${v} ${path}`);
			}
			assert.equal(detect(read(`${v}.error.txt`))[0].target, 'errlog', v);
			for (const c of ['unknown', 'semicolon', 'host', 'duplicate', 'bind']) assert.equal(nginxHints(parseNginxError(read(`${v}.t-${c}.txt`))).length, 1, `${v} ${c}`);
		}
	});
}, 1800000);
