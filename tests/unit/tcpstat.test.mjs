import { it } from 'vitest';
// tcpstat.ts: 실제 netstat -s · nstat -az · /proc/net/{snmp,netstat} (tests/fixtures/netstat/make.sh: 배포판 다섯 × 경우 넷, 시나리오 전·후)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isTcpStat, parseTcpStat, diffTcpStat, tcpStatHints, keyRows, PHRASE } from '../../src/lib/tcpstat.ts';
import { isSockets, isSsSummary } from '../../src/lib/sockets.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/netstat/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const DISTROS = ['debian-12', 'ubuntu-24.04', 'rocky-9', 'alpine-3.20', 'amazonlinux-2'];
const CASES = ['clean', 'overflow', 'abort', 'loss'];
const answer = (d, c) => Object.fromEntries(read(`${d}.${c}.answer.txt`).trim().split('\n').map((l) => l.split(' ').slice(1)).map(([k, v]) => [k, Number(v)]));
const titles = (hs) => hs.map((h) => `${h.level} ${h.title}`);

it('세 형식을 알아보고 출처를 맞힌다 (배포판 다섯 × 경우 넷)', () => {
	for (const d of DISTROS)
		for (const c of CASES)
			for (const [f, src] of [['netstat-s', 'netstat'], ['nstat', 'nstat'], ['proc', 'proc']]) {
				const t = read(`${d}.${c}.${f}.txt`);
				assert.ok(isTcpStat(t), `${d}.${c}.${f}`);
				assert.equal(parseTcpStat(t).source, src, `${d}.${c}.${f}`);
			}
});

it('netstat -s · nstat 로 읽은 값이 같은 순간의 /proc 값과 모두 같다 (Tcp·TcpExt·Udp)', () => {
	for (const d of DISTROS)
		for (const c of CASES) {
			const proc = parseTcpStat(read(`${d}.${c}.proc.txt`)).values;
			for (const f of ['netstat-s', 'nstat']) {
				const v = parseTcpStat(read(`${d}.${c}.${f}.txt`)).values;
				let same = 0;
				for (const [k, x] of v) {
					if (!/^(Tcp|TcpExt|Udp)[A-Z]/.test(k) || !proc.has(k)) continue;
					assert.equal(x, proc.get(k), `${d}.${c}.${f} ${k}`);
					same++;
				}
				// netstat -s 는 0 인 TcpExt 값을 거의 빼고 찍는다: Tcp 의 열 개는 늘 있다
				assert.ok(same >= (f === 'nstat' ? 100 : 15), `${d}.${c}.${f}: ${same}`);
				for (const k of ['TcpActiveOpens', 'TcpPassiveOpens', 'TcpInSegs', 'TcpOutSegs', 'TcpRetransSegs', 'TcpOutRsts', 'TcpEstabResets']) assert.equal(v.get(k), proc.get(k), `${d}.${c}.${f} ${k}`);
			}
		}
});

it('netstat -s 의 Tcp·TcpExt·Udp 절에 표에 없는 문장이 없다 (값을 놓치지 않는다)', () => {
	const missed = new Set();
	for (const d of DISTROS)
		for (const c of CASES)
			for (const f of ['netstat-s', 'before.netstat-s']) {
				let sec = '';
				for (const l of read(`${d}.${c}.${f}.txt`).split('\n')) {
					const s = /^(\w+):\s*$/.exec(l);
					if (s) sec = s[1];
					const m = /^\s+(\d+) (.+)$/.exec(l);
					if (m && ['Tcp', 'TcpExt', 'Udp'].includes(sec) && !PHRASE[sec][m[2]]) missed.add(`${sec}: ${m[2]}`);
				}
			}
	assert.deepEqual([...missed], []);
});

it('시나리오 전·후의 차이가 tcp.py 가 일으킨 일과 맞는다', () => {
	for (const d of DISTROS) {
		const delta = (c, f = 'nstat') => diffTcpStat(parseTcpStat(read(`${d}.${c}.before.${f}.txt`)), parseTcpStat(read(`${d}.${c}.${f}.txt`))).values;
		const clean = delta('clean');
		assert.equal(clean.get('TcpActiveOpens'), answer(d, 'clean').connections, d);
		assert.equal(clean.get('TcpRetransSegs'), 0, d);
		const ov = delta('overflow');
		// 연결 30 중 accept 대기열(backlog 1)에 들어간 2개 말고는 시간 초과: 버린 SYN 은 그 재시도까지
		assert.equal(answer(d, 'overflow').connected + answer(d, 'overflow').timedout, 30);
		assert.ok(ov.get('TcpExtListenOverflows') >= answer(d, 'overflow').timedout, `${d} ${ov.get('TcpExtListenOverflows')}`);
		assert.equal(ov.get('TcpExtListenDrops'), ov.get('TcpExtListenOverflows'), d);
		assert.ok(ov.get('TcpExtTCPSynRetrans') >= answer(d, 'overflow').timedout, d);
		assert.equal(delta('abort').get('TcpExtTCPAbortOnClose'), answer(d, 'abort').unread_closes, d);
		const loss = delta('loss');
		assert.ok(loss.get('TcpRetransSegs') / (loss.get('TcpOutSegs') + loss.get('TcpRetransSegs')) > 0.05, d);
		// netstat -s 로 뺀 것도 같다
		for (const c of CASES) for (const k of ['TcpRetransSegs', 'TcpExtListenOverflows', 'TcpExtTCPAbortOnClose']) assert.equal(delta(c, 'netstat-s').get(k) ?? 0, delta(c).get(k), `${d} ${c} ${k}`);
	}
});

it('경우마다 알림: 차이(diff) 로 본 것', () => {
	for (const d of DISTROS) {
		const hints = (c) => tcpStatHints(diffTcpStat(parseTcpStat(read(`${d}.${c}.before.nstat.txt`)), parseTcpStat(read(`${d}.${c}.nstat.txt`))), true);
		assert.deepEqual(titles(hints('clean')), ['info 눈에 띄는 TCP 문제 없음'], d);
		const ov = hints('overflow');
		assert.match(ov[0].title, /^accept 대기열 넘침 1\d\d번 \(버린 SYN 1\d\d개\)$/, d);
		assert.equal(ov[0].level, 'error', d);
		assert.match(ov[0].body, /두 번 찍은 사이에/);
		// 버려진 SYN 을 다시 보낸 것이 재전송의 거의 전부 (OutSegs 는 처음 보낸 것만)
		const re = ov.find((h) => /^재전송 /.test(h.title));
		assert.ok(re && re.level === 'error', `${d} ${titles(ov)}`);
		assert.match(re.body, /그중 SYN 재전송 1\d\d번/);
		assert.deepEqual(titles(hints('abort')), ['info 읽지 않은 데이터를 두고 닫아 RST 10번'], d);
		const loss = hints('loss');
		// 보낸 양은 손실이 꼬리에 겹치면 60초 제한에 걸려 달라진다 (tcp.py): 비율이 5% 를 넘어 오류인지만
		assert.match(loss[0].title, /^재전송 [\d.]+% \(보낸 세그먼트 [\d,]+개 중 [\d,]+개\)$/, d);
		assert.equal(loss[0].level, 'error', d);
	}
});

it('하나만 붙이면 누적이라고 말하고 다시 찍기를 권한다, 세 형식이 같은 알림', () => {
	for (const d of DISTROS) {
		const hs = ['netstat-s', 'nstat', 'proc'].map((f) => tcpStatHints(parseTcpStat(read(`${d}.overflow.${f}.txt`))));
		assert.deepEqual(titles(hs[0]), titles(hs[2]), d);
		assert.deepEqual(titles(hs[1]), titles(hs[2]), d);
		assert.match(hs[2][0].title, /^accept 대기열 넘침/);
		assert.match(hs[2][0].body, /부팅\(이름공간이 생긴\) 뒤 누적으로[\s\S]*「이전」 칸/);
		// 누적만으로는 100번대라 오류가 아니라 경고 (1000번 넘으면 오류)
		assert.equal(hs[2][0].level, 'warning');
	}
});

it('diffTcpStat: CurrEstab 은 빼지 않고, 줄었으면 (재부팅) 지금 값', () => {
	const a = { source: 'nstat', values: new Map([['TcpCurrEstab', 5], ['TcpRetransSegs', 10], ['TcpOutSegs', 100]]) };
	const b = { source: 'nstat', values: new Map([['TcpCurrEstab', 7], ['TcpRetransSegs', 3], ['TcpOutSegs', 150], ['TcpExtNew', 4]]) };
	assert.deepEqual([...diffTcpStat(a, b).values], [['TcpCurrEstab', 7], ['TcpRetransSegs', 3], ['TcpOutSegs', 50], ['TcpExtNew', 4]]);
});

it('알림 기준: 재전송 1%·5%, 보낸 것 100 미만은 비율을 보지 않음, SYN cookies·메모리·받기 버퍼·UDP', () => {
	const S = (o) => ({ source: 'nstat', values: new Map(Object.entries(o)) });
	assert.equal(tcpStatHints(S({ TcpOutSegs: 990, TcpRetransSegs: 9 }))[0].title, '눈에 띄는 TCP 문제 없음');
	assert.deepEqual(titles(tcpStatHints(S({ TcpOutSegs: 990, TcpRetransSegs: 10 }))).slice(0, 1), ['warning 재전송 1.0% (보낸 세그먼트 1,000개 중 10개)']);
	assert.equal(tcpStatHints(S({ TcpOutSegs: 950, TcpRetransSegs: 50 }))[0].level, 'error');
	assert.equal(tcpStatHints(S({ TcpOutSegs: 50, TcpRetransSegs: 40 }))[0].title, '눈에 띄는 TCP 문제 없음');
	assert.equal(tcpStatHints(S({ TcpExtListenOverflows: 1000, TcpExtListenDrops: 1000 }))[0].level, 'error');
	const t = titles(tcpStatHints(S({ TcpExtSyncookiesSent: 3, TcpExtTCPMemoryPressures: 1, TcpExtPruneCalled: 2, TcpExtTCPRcvCollapsed: 1, UdpRcvbufErrors: 7, TcpExtTCPAbortOnTimeout: 2, TcpExtTCPAbortOnData: 4, TcpInErrs: 1, TcpExtTCPBacklogDrop: 5 })));
	assert.deepEqual(t, ['warning SYN cookies 3번 보냄', 'info 닫은 뒤 데이터가 와서 RST 4번', 'warning 재전송 끝에 포기한 연결 2개', 'error TCP 메모리 부족 1번', 'warning 받기 버퍼가 모자라 정리 3번', 'warning 소켓 backlog 에서 버린 패킷 5개', 'warning 잘못된 세그먼트 1개', 'warning UDP 받기 버퍼 넘침 7번']);
});

it('keyRows: 있는 값만 설명과 함께', () => {
	const r = keyRows(parseTcpStat(read('debian-12.overflow.proc.txt')));
	assert.deepEqual(r.find(([k]) => k === 'TcpExtListenOverflows').slice(2), ['accept 대기열 넘침']);
	assert.ok(r.length >= 15);
	assert.ok(keyRows(parseTcpStat(read('debian-12.overflow.netstat-s.txt'))).length < r.length, 'netstat -s 는 0 인 값을 뺀다');
});

it('다른 출력은 TCP 통계로 보지 않는다 (ss·netstat -tan·ss -s), 소켓 탭도 이것을 가져가지 않는다', () => {
	for (const f of fs.readdirSync(new URL('../fixtures/sockets/', import.meta.url)).filter((f) => f.endsWith('.txt'))) assert.ok(!isTcpStat(fs.readFileSync(new URL(`../fixtures/sockets/${f}`, import.meta.url), 'utf8')), f);
	for (const d of DISTROS) for (const f of ['netstat-s', 'nstat', 'proc']) {
		const t = read(`${d}.overflow.${f}.txt`);
		assert.ok(!isSockets(t) && !isSsSummary(t), `${d} ${f}`);
	}
	assert.equal(parseTcpStat('hello\nworld'), null);
});

it('홈 감지: 세 형식 모두 TCP 통계 탭으로', () => {
	for (const d of DISTROS) for (const f of ['netstat-s', 'nstat', 'proc']) {
		const top = detect(read(`${d}.loss.${f}.txt`))[0];
		assert.deepEqual([top?.slug, top?.target], ['server-tools', 'tcpstat'], `${d} ${f}`);
	}
});
