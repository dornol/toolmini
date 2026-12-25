import { it } from 'vitest';
// TCP 통계 읽기(tcpstat.ts)를 지금 찍은 출력으로: tests/fixtures/netstat/make.sh 를 임시 폴더에서 다시 돌려 (배포판 다섯 × 경우 넷)
// netstat -s·nstat 의 값이 같은 순간의 /proc 과 같고, 시나리오 전·후의 차이가 tcp.py 가 일으킨 일과 맞고, 경우마다 맞는 알림이 나오는지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseTcpStat, diffTcpStat, tcpStatHints, PHRASE } from '../../src/lib/tcpstat.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 netstat -s · nstat · /proc (배포판 다섯 × 경우 넷)', () => {
	remake('netstat', ['make.sh', 'tcp.py'], ({ read, list }) => {
		const answers = list(/\.answer\.txt$/);
		assert.equal(answers.length, 20);
		for (const af of answers) {
			const [d, c] = af.split('.').slice(0, -2).join('.').match(/^(.+)\.(\w+)$/).slice(1);
			const a = Object.fromEntries(read(af).trim().split('\n').map((l) => l.split(' ').slice(1)).map(([k, v]) => [k, +v]));
			const proc = parseTcpStat(read(`${d}.${c}.proc.txt`)).values;
			for (const f of ['netstat-s', 'nstat']) {
				const t = read(`${d}.${c}.${f}.txt`);
				for (const [k, x] of parseTcpStat(t).values) if (/^(Tcp|TcpExt|Udp)[A-Z]/.test(k) && proc.has(k)) assert.equal(x, proc.get(k), `${d} ${c} ${f} ${k}`);
				assert.equal(detect(t)[0].target, 'tcpstat', `${d} ${c} ${f}`);
			}
			// 새 net-tools 가 문장을 바꾸면 여기서 안다
			let sec = '';
			for (const l of read(`${d}.${c}.netstat-s.txt`).split('\n')) {
				const s = /^(\w+):\s*$/.exec(l);
				if (s) sec = s[1];
				const m = /^\s+(\d+) (.+)$/.exec(l);
				if (m && ['Tcp', 'TcpExt', 'Udp'].includes(sec)) assert.ok(PHRASE[sec][m[2]], `${d} ${sec}: ${m[2]}`);
			}
			const delta = diffTcpStat(parseTcpStat(read(`${d}.${c}.before.nstat.txt`)), parseTcpStat(read(`${d}.${c}.nstat.txt`)));
			const h = tcpStatHints(delta, true);
			if (c === 'clean') assert.equal(h[0].title, '눈에 띄는 TCP 문제 없음', d);
			if (c === 'overflow') {
				assert.ok(delta.values.get('TcpExtListenOverflows') >= a.timedout, d);
				assert.match(h[0].title, /^accept 대기열 넘침/, d);
			}
			if (c === 'abort') assert.equal(delta.values.get('TcpExtTCPAbortOnClose'), a.unread_closes, d);
			if (c === 'loss') assert.match(h[0].title, /^재전송 [\d.]+%/, d);
		}
	});
}, 3600000);
