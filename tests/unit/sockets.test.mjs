import { it } from 'vitest';
// /server-tools 의 소켓 상태 읽기 (sockets.ts). 정답: tests/fixtures/sockets/make.sh 가 배포판 5가지에서 conns.py 로
// LISTEN 2·ESTABLISHED 5쌍·CLOSE_WAIT 3 (+ 짝 FIN_WAIT2 3)·TIME_WAIT 4 를 만든 뒤 찍은 ss·netstat 과, 같은 순간의 /proc/net/tcp (커널)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isSockets, isSsSummary, parseSockets, parseSsSummary, socketHints, summaryHints, groupBy } from '../../src/lib/sockets.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/sockets/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const files = fs.readdirSync(D).filter((f) => f.endsWith('.txt'));
const lists = files.filter((f) => !f.endsWith('.ss-s.txt'));
const distro = (f) => f.split('.').slice(0, -2).join('.');
const key = (c) => `${c.state} ${c.local}:${c.localPort} ${c.peer}:${c.peerPort ?? '*'}`;
const WANT = { LISTEN: 2, ESTABLISHED: 10, CLOSE_WAIT: 3, FIN_WAIT2: 3, TIME_WAIT: 4 };

it('fixture: 배포판 5가지 × ss -tan·-tanp·-s·/proc (+ netstat 이 있는 4가지) = 24개', () => {
	assert.equal(files.length, 24);
	assert.equal(files.filter((f) => f.endsWith('.netstat-tan.txt')).length, 4);
});

it('127.0.0.1 의 상태별 수가 conns.py 가 만든 그대로, 출처(ss·netstat·proc)를 알아본다', () => {
	for (const f of lists) {
		const s = parseSockets(read(f));
		assert.equal(s.source, f.includes('.ss-') ? 'ss' : f.includes('netstat') ? 'netstat' : 'proc', f);
		const c = {};
		for (const x of s.conns.filter((x) => x.local === '127.0.0.1')) c[x.state] = (c[x.state] ?? 0) + 1;
		assert.deepEqual(c, WANT, f);
	}
});

it('ss·netstat 이 같은 순간의 /proc/net/tcp 와 연결 하나하나까지 같다 (주소·포트·상태, 큐)', () => {
	for (const f of lists.filter((x) => !x.endsWith('.proc.txt'))) {
		const mine = parseSockets(read(f)).conns.filter((c) => c.local === '127.0.0.1');
		const kernel = parseSockets(read(`${distro(f)}.proc.txt`)).conns.filter((c) => c.local === '127.0.0.1');
		assert.deepEqual(mine.map(key).sort(), kernel.map(key).sort(), f);
		// CLOSE_WAIT 는 받고 안 읽은 FIN 1바이트가 Recv-Q 에 (ss·netstat), /proc 의 rx_queue 도 1
		for (const c of mine.filter((x) => x.state === 'CLOSE_WAIT')) assert.equal(c.recvQ, 1, f);
	}
	for (const f of lists.filter((x) => x.endsWith('.proc.txt'))) for (const c of parseSockets(read(f)).conns.filter((x) => x.state === 'CLOSE_WAIT')) assert.equal(c.recvQ, 1, f);
	// ss 의 LISTEN Send-Q 는 backlog (conns.py 의 listen(64)), -p 는 프로세스 이름·PID (앱이 이미 닫은 TIME_WAIT·FIN_WAIT2 는 주인이 없다)
	for (const f of lists.filter((x) => x.includes('.ss-'))) {
		const s = parseSockets(read(f));
		assert.deepEqual(s.conns.filter((c) => c.state === 'LISTEN').map((c) => [c.localPort, c.sendQ, c.recvQ]), [[8080, 64, 0], [9090, 64, 0]], f);
		if (f.includes('tanp')) assert.ok(s.conns.filter((c) => c.local === '127.0.0.1').every((c) => (c.state === 'TIME_WAIT' || c.state === 'FIN_WAIT2' ? c.process === null : /^python3 pid \d+$/.test(c.process))), f);
	}
});

it('알림: CLOSE_WAIT 는 서버 포트 9090 으로 묶어 (3개는 안내, 10·100 부터 경고·오류), TIME_WAIT 는 상대로 묶어 1000·5000·20000, accept 대기', () => {
	for (const f of lists) {
		const s = parseSockets(read(f));
		const h = socketHints(s);
		assert.equal(h.length, 1, f);
		assert.equal(h[0].level, 'info', f);
		assert.match(h[0].title, f.includes('tanp') ? /^CLOSE_WAIT 3개: 127\.0\.0\.1:9090 \(python3 pid \d+\) 3개$/ : /^CLOSE_WAIT 3개: 127\.0\.0\.1:9090 3개$/, f);
	}
	const s = parseSockets(read('debian-12.ss-tan.txt'));
	const cw = s.conns.find((c) => c.state === 'CLOSE_WAIT');
	const tw = s.conns.find((c) => c.state === 'TIME_WAIT' && c.peerPort === 8080);
	const many = (c, n) => ({ ...s, conns: Array.from({ length: n }, (_, i) => ({ ...c, localPort: c.state === 'TIME_WAIT' ? 30000 + i : c.localPort })), counts: { [c.state]: n } });
	const lv = (x) => socketHints(x)[0]?.level ?? null;
	assert.deepEqual([lv(many(cw, 9)), lv(many(cw, 10)), lv(many(cw, 99)), lv(many(cw, 100))], ['info', 'warning', 'warning', 'error']);
	assert.deepEqual([lv(many(tw, 999)), lv(many(tw, 1000)), lv(many(tw, 5000)), lv(many(tw, 20000))], [null, 'info', 'warning', 'error']);
	assert.match(socketHints(many(tw, 1000))[0].title, /^TIME_WAIT 1,000개: 127\.0\.0\.1:8080 1,000개$/);
	assert.deepEqual(groupBy(s, 'ESTABLISHED', (c) => String(c.localPort))[0], ['8080', 5]);
	// LISTEN 의 Recv-Q: 차기 시작하면 경고, backlog 만큼 차면 오류 (ss 만: netstat 의 LISTEN 큐는 뜻이 다르다)
	const lis = (q) => socketHints({ ...s, conns: s.conns.map((c) => (c.state === 'LISTEN' && c.localPort === 8080 ? { ...c, recvQ: q } : c)) }).filter((h) => /accept 대기/.test(h.title)).map((h) => h.level);
	assert.deepEqual([lis(0), lis(1), lis(63), lis(64)], [[], ['warning'], ['warning'], ['error']]);
	// netstat 은 backlog 크기를 모른다: 대기가 있으면 경고까지만
	const ns = parseSockets(read('debian-12.netstat-tan.txt'));
	const nsl = socketHints({ ...ns, conns: ns.conns.map((c) => (c.state === 'LISTEN' && c.localPort === 8080 ? { ...c, recvQ: 100 } : c)) }).filter((h) => /accept 대기/.test(h.title));
	assert.deepEqual(nsl.map((h) => `${h.level}:${h.title}`), ['warning:127.0.0.1:8080 의 accept 대기 100개 (backlog 크기는 ss 로)']);
	const syn = socketHints({ ...s, counts: { ...s.counts, SYN_RECV: 100 } }).some((h) => /^SYN_RECV 100개$/.test(h.title));
	assert.ok(syn);
	const rq = socketHints({ ...s, conns: s.conns.map((c, i) => (i === 3 && c.state === 'ESTABLISHED' ? { ...c, recvQ: 2 ** 20 } : c)) });
	assert.equal(rq.some((h) => /^받고도 안 읽은 데이터가 1MiB 넘는 연결 1개$/.test(h.title)), s.conns[3].state === 'ESTABLISHED');
});

it('ss -s: 목록과 수가 다른 요약 (sockstat), TIME_WAIT 문턱', () => {
	for (const f of files.filter((x) => x.endsWith('.ss-s.txt'))) {
		const m = parseSsSummary(read(f));
		assert.ok(isSsSummary(read(f)), f);
		assert.ok(m.tcp >= m.estab + m.timewait && m.estab >= 10 && m.timewait >= 4, `${f}: ${JSON.stringify(m)}`);
		assert.deepEqual(summaryHints(m).map((h) => h.level), ['info'], f);
		assert.equal(detect(read(f))[0].target, 'sockets', f);
	}
	const m = parseSsSummary(read('debian-12.ss-s.txt'));
	assert.deepEqual([5000, 20000, 4999].map((tw) => summaryHints({ ...m, timewait: tw })[1]?.level ?? null), ['warning', 'error', null]);
	assert.equal(summaryHints({ ...m, orphaned: 1000 })[1].title, '주인 없는 소켓 1000개');
});

it('알아보기·홈 감지: 목록 20개 모두 /server-tools 소켓 탭, IPv6 주소, 다른 글·긴 줄', () => {
	for (const f of lists) {
		assert.ok(isSockets(read(f)), f);
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'sockets', 92], f);
	}
	// IPv6: ss 의 [::1]:8080, netstat 의 :::8080, /proc/net/tcp6
	const v6 = parseSockets('State  Recv-Q Send-Q Local Address:Port Peer Address:Port\nLISTEN 0      100            [::1]:8080          [::]:*\nESTAB  0      0     [::ffff:10.0.0.5]:8080 [::ffff:10.0.0.9]:51234');
	assert.deepEqual(v6.conns.map((c) => `${c.local}|${c.localPort}|${c.peer}|${c.peerPort}`), ['::1|8080|::|null', '::ffff:10.0.0.5|8080|::ffff:10.0.0.9|51234']);
	const ns6 = parseSockets('Proto Recv-Q Send-Q Local Address           Foreign Address         State\ntcp6       0      0 :::8080                 :::*                    LISTEN');
	assert.deepEqual([ns6.conns[0].local, ns6.conns[0].localPort], ['::', 8080]);
	const p6 = parseSockets('  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 00000000000000000000000001000000:1F90 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 1 1 0000000000000000 100 0 0 10 0');
	assert.deepEqual([p6.conns[0].local, p6.conns[0].localPort, p6.conns[0].state], ['::1', 8080, 'LISTEN']);
	// ss -a 처럼 Netid 칸이 붙은 것 (tcp·udp 가 섞임): tcp 줄은 같은 연결
	const withNetid = read('debian-12.ss-tan.txt').split('\n').map((l, i) => (i === 0 ? `Netid ${l}` : l.trim() ? `tcp   ${l}` : l)).join('\n');
	assert.deepEqual(parseSockets(withNetid).conns.map(key), parseSockets(read('debian-12.ss-tan.txt')).conns.map(key));
	assert.equal(isSockets('State of things'), false);
	assert.equal(parseSockets('hello'), null);
	const t = performance.now();
	parseSockets('State Recv-Q Send-Q Local Address:Port Peer Address:Port\n' + 'ESTAB '.repeat(1e5));
	assert.ok(performance.now() - t < 300);
});
