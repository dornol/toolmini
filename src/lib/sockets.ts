/**
 * TCP 연결 상태 읽기: ss -tan(p) · netstat -tan (net-tools·busybox) · /proc/net/tcp(6) · ss -s.
 * 정답: tests/fixtures/sockets/make.sh 가 Debian 12, Ubuntu 24.04, Rocky 9, Alpine 3.20, Amazon Linux 2 에서
 * conns.py 로 LISTEN 2·ESTABLISHED 5쌍·CLOSE_WAIT 3 (+ 짝 FIN_WAIT2 3)·TIME_WAIT 4 를 만든 뒤 찍은 출력과 같은 순간의 /proc/net/tcp
 *  - 상태 이름: ss 는 ESTAB·CLOSE-WAIT·TIME-WAIT, netstat 은 ESTABLISHED·CLOSE_WAIT·TIME_WAIT, /proc 는 16진 번호 (01 ESTABLISHED … 0A LISTEN)
 *  - ss 의 LISTEN 줄은 Recv-Q 가 지금 accept 를 기다리는 수, Send-Q 가 backlog 크기
 *  - ss -s 는 /proc/net/sockstat 를 세어 목록과 수가 다르다 (닫힌 소켓까지)
 */
import type { Hint } from './gclog';

export type TcpState = 'ESTABLISHED' | 'SYN_SENT' | 'SYN_RECV' | 'FIN_WAIT1' | 'FIN_WAIT2' | 'TIME_WAIT' | 'CLOSE' | 'CLOSE_WAIT' | 'LAST_ACK' | 'LISTEN' | 'CLOSING';
export type Conn = { state: TcpState; local: string; localPort: number; peer: string; peerPort: number | null; recvQ: number; sendQ: number; process: string | null };
export type Sockets = { source: 'ss' | 'netstat' | 'proc'; conns: Conn[]; counts: Partial<Record<TcpState, number>> };
export type SsSummary = { total: number; tcp: number; estab: number; closed: number; orphaned: number; timewait: number };

const NAME: Record<string, TcpState> = {
	ESTAB: 'ESTABLISHED',
	ESTABLISHED: 'ESTABLISHED',
	'SYN-SENT': 'SYN_SENT',
	SYN_SENT: 'SYN_SENT',
	'SYN-RECV': 'SYN_RECV',
	SYN_RECV: 'SYN_RECV',
	'FIN-WAIT-1': 'FIN_WAIT1',
	FIN_WAIT1: 'FIN_WAIT1',
	'FIN-WAIT-2': 'FIN_WAIT2',
	FIN_WAIT2: 'FIN_WAIT2',
	'TIME-WAIT': 'TIME_WAIT',
	TIME_WAIT: 'TIME_WAIT',
	CLOSE: 'CLOSE',
	UNCONN: 'CLOSE',
	'CLOSE-WAIT': 'CLOSE_WAIT',
	CLOSE_WAIT: 'CLOSE_WAIT',
	'LAST-ACK': 'LAST_ACK',
	LAST_ACK: 'LAST_ACK',
	LISTEN: 'LISTEN',
	CLOSING: 'CLOSING'
};
const PROC_STATE: TcpState[] = ['ESTABLISHED', 'SYN_SENT', 'SYN_RECV', 'FIN_WAIT1', 'FIN_WAIT2', 'TIME_WAIT', 'CLOSE', 'CLOSE_WAIT', 'LAST_ACK', 'LISTEN', 'CLOSING'];

const SS_HEAD = /^(?:Netid\s+)?State\s+Recv-Q\s+Send-Q\s+Local Address:Port\s+Peer Address:Port/;
const NETSTAT_HEAD = /^Proto\s+Recv-Q\s+Send-Q\s+Local Address\s+Foreign Address\s+State/;
// tcp 는 rem_address, tcp6 는 remote_address
const PROC_HEAD = /^\s*sl\s+local_address\s+rem(?:ote)?_address\s+st\s+tx_queue/;

export function isSockets(text: string): boolean {
	const head = text.slice(0, 3000).split(/\r?\n/, 6);
	return head.some((l) => SS_HEAD.test(l) || NETSTAT_HEAD.test(l) || PROC_HEAD.test(l));
}
export function isSsSummary(text: string): boolean {
	return /^Total: \d+/m.test(text.slice(0, 500)) && /^TCP:\s+\d+ \(estab \d+, closed \d+, orphaned \d+, timewait \d+\)/m.test(text.slice(0, 1000));
}

/** 「127.0.0.1:8080」 「[::1]:8080」 「*:22」 「:::8080」 (netstat 의 IPv6) → 주소·포트 */
function hostPort(s: string): [string, number | null] {
	const m = /^(.*)[:.](\d+|\*)$/.exec(s);
	if (!m) return [s, null];
	return [m[1].replace(/^\[(.*)\]$/, '$1').replace(/%\w+$/, ''), m[2] === '*' ? null : +m[2]];
}

/** /proc/net/tcp 의 「0100007F:1F90」 (IPv4 는 작은 끝 순서) */
function procAddr(s: string): [string, number] {
	const [h, p] = s.split(':');
	if (h.length === 8)
		return [
			h
				.match(/../g)!
				.reverse()
				.map((x) => parseInt(x, 16))
				.join('.'),
			parseInt(p, 16)
		];
	// IPv6: 4바이트 묶음마다 작은 끝
	const words = h.match(/.{8}/g)!.map((w) => w.match(/../g)!.reverse().join(''));
	const hex = words.join('').match(/.{4}/g)!.map((x) => x.replace(/^0+(?=.)/, ''));
	return [hex.join(':').replace(/(^|:)0(:0)+(:|$)/, '::'), parseInt(p, 16)];
}

export function parseSockets(text: string): Sockets | null {
	const lines = text.split(/\r?\n/).filter((l) => l.length <= 1000);
	const conns: Conn[] = [];
	let source: Sockets['source'] | null = null;
	for (const l of lines) {
		if (SS_HEAD.test(l)) source = 'ss';
		else if (NETSTAT_HEAD.test(l)) source = 'netstat';
		else if (PROC_HEAD.test(l)) source = 'proc';
		if (!source) continue;
		const p = l.trim().split(/\s+/);
		if (source === 'ss') {
			// 「tcp ESTAB …」 (-a 로 Netid 칸이 있을 때) 도
			const q = /^(tcp|udp|u_\w+|raw)$/.test(p[0]) ? p.slice(1) : p;
			const st = NAME[q[0]];
			if (!st || q.length < 5 || !/^\d+$/.test(q[1])) continue;
			const [la, lp] = hostPort(q[3]);
			const [pa, pp] = hostPort(q[4]);
			conns.push({ state: st, local: la, localPort: lp ?? 0, peer: pa, peerPort: pp, recvQ: +q[1], sendQ: +q[2], process: /users:\(\("([^"]+)",pid=(\d+)/.exec(l)?.slice(1).join(' pid ') ?? null });
		} else if (source === 'netstat') {
			if (!/^tcp6?$/.test(p[0]) || p.length < 6) continue;
			const st = NAME[p[5]];
			if (!st) continue;
			const [la, lp] = hostPort(p[3]);
			const [pa, pp] = hostPort(p[4]);
			conns.push({ state: st, local: la, localPort: lp ?? 0, peer: pa, peerPort: pp, recvQ: +p[1], sendQ: +p[2], process: p[6] && /^\d+\//.test(p[6]) ? p[6] : null });
		} else {
			if (!/^\d+:$/.test(p[0]) || p.length < 5) continue;
			const st = PROC_STATE[parseInt(p[3], 16) - 1];
			if (!st) continue;
			const [la, lp] = procAddr(p[1]);
			const [pa, pp] = procAddr(p[2]);
			const [tx, rx] = p[4].split(':').map((x) => parseInt(x, 16));
			conns.push({ state: st, local: la, localPort: lp, peer: pa, peerPort: st === 'LISTEN' ? null : pp, recvQ: rx, sendQ: tx, process: null });
		}
	}
	if (!source || !conns.length) return null;
	const counts: Sockets['counts'] = {};
	for (const c of conns) counts[c.state] = (counts[c.state] ?? 0) + 1;
	return { source, conns, counts };
}

export function parseSsSummary(text: string): SsSummary | null {
	const t = /^Total: (\d+)/m.exec(text);
	const m = /^TCP:\s+(\d+) \(estab (\d+), closed (\d+), orphaned (\d+), timewait (\d+)\)/m.exec(text);
	return t && m ? { total: +t[1], tcp: +m[1], estab: +m[2], closed: +m[3], orphaned: +m[4], timewait: +m[5] } : null;
}

/** 그 상태의 연결을 key 로 묶어 많은 순 */
export function groupBy(s: Sockets, state: TcpState, key: (c: Conn) => string): [string, number][] {
	const m = new Map<string, number>();
	for (const c of s.conns) if (c.state === state) m.set(key(c), (m.get(key(c)) ?? 0) + 1);
	return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
const ep = (a: string, p: number | null) => (a.includes(':') ? `[${a}]:${p ?? '*'}` : `${a}:${p ?? '*'}`);

export function socketHints(s: Sockets): Hint[] {
	const out: Hint[] = [];
	const n = (k: TcpState) => s.counts[k] ?? 0;
	const cw = n('CLOSE_WAIT');
	if (cw) {
		const top = groupBy(s, 'CLOSE_WAIT', (c) => `${ep(c.local, c.localPort)}${c.process ? ` (${c.process})` : ''}`).slice(0, 3);
		out.push({ level: cw >= 100 ? 'error' : cw >= 10 ? 'warning' : 'info', title: `CLOSE_WAIT ${cw}개: ${top.map(([k, v]) => `${k} ${v}개`).join(', ')}`, body: '상대가 연결을 닫았는데 이쪽 앱이 소켓을 닫지 않은 것입니다. 계속 늘면 누수입니다: HTTP 클라이언트 응답 본문을 다 읽고 닫았는지(try-with-resources), 커넥션 풀 반납을 보세요. 이 상태는 앱이 close() 할 때까지 남아 파일 디스크립터를 차지합니다.' });
	}
	const tw = n('TIME_WAIT');
	if (tw >= 1000) {
		const top = groupBy(s, 'TIME_WAIT', (c) => ep(c.peer, c.peerPort)).slice(0, 3);
		out.push({ level: tw >= 20000 ? 'error' : tw >= 5000 ? 'warning' : 'info', title: `TIME_WAIT ${tw.toLocaleString('ko-KR')}개: ${top.map(([k, v]) => `${k} ${v.toLocaleString('ko-KR')}개`).join(', ')}`, body: '먼저 닫은 쪽에 60초 동안 남습니다. 같은 상대로 매우 많으면 연결을 재사용하지 않고 매번 새로 여는 것입니다: 커넥션 풀·HTTP keep-alive 를 쓰세요. 나가는 연결이 수만 개면 임시 포트(기본 32768~60999, 약 2만 8천 개)가 바닥나 「Cannot assign requested address」 가 납니다.' });
	}
	const sr = n('SYN_RECV');
	if (sr >= 100) out.push({ level: 'warning', title: `SYN_RECV ${sr}개`, body: '연결 요청을 받고 마지막 ACK 를 기다리는 중입니다. 많으면 SYN flood 이거나 앱이 accept 를 늦게 합니다 (net.ipv4.tcp_max_syn_backlog·syncookies).' });
	// LISTEN 의 Recv-Q 는 셋 다 accept 대기 수. backlog 크기(Send-Q)는 ss 만 준다 (netstat·/proc 은 0)
	for (const c of s.conns.filter((x) => x.state === 'LISTEN' && x.recvQ > 0))
		out.push({
			level: s.source === 'ss' && c.recvQ >= c.sendQ ? 'error' : 'warning',
			title: `${ep(c.local, c.localPort)} 의 accept 대기 ${c.recvQ}개 (${s.source === 'ss' ? `backlog ${c.sendQ}` : 'backlog 크기는 ss 로'})`, body: 'LISTEN 줄의 Recv-Q 는 연결이 맺어졌는데 앱이 아직 accept 하지 않은 수입니다. backlog 만큼 차면 새 연결을 버립니다: 앱의 accept 스레드가 막혔는지, Tomcat acceptCount·somaxconn 을 보세요.'
		});
	const est = s.conns.filter((c) => c.state === 'ESTABLISHED' && c.recvQ >= 1024 * 1024);
	if (est.length) out.push({ level: 'warning', title: `받고도 안 읽은 데이터가 1MiB 넘는 연결 ${est.length}개`, body: 'ESTABLISHED 의 Recv-Q 는 커널에 도착했는데 앱이 아직 읽지 않은 바이트입니다. 앱이 바쁘거나 그 연결을 읽는 스레드가 막혔습니다.' });
	return out;
}

export function summaryHints(m: SsSummary): Hint[] {
	const out: Hint[] = [{ level: 'info', title: `TCP ${m.tcp}개 (estab ${m.estab} · timewait ${m.timewait} · orphaned ${m.orphaned})`, body: 'ss -s 는 /proc/net/sockstat 로 세어 상태별 수는 대략입니다. 어느 포트·상대인지는 ss -tanp 를 붙여 넣으세요.' }];
	if (m.timewait >= 5000) out.push({ level: m.timewait >= 20000 ? 'error' : 'warning', title: `TIME_WAIT ${m.timewait.toLocaleString('ko-KR')}개`, body: '연결을 재사용하지 않고 매번 새로 여는 것일 수 있습니다: 커넥션 풀·keep-alive 를 쓰세요. ss -tan state time-wait 으로 상대를 보세요.' });
	if (m.orphaned >= 1000) out.push({ level: 'warning', title: `주인 없는 소켓 ${m.orphaned}개`, body: '앱은 닫았는데 커널이 아직 보내는 중인 소켓입니다 (net.ipv4.tcp_max_orphans).' });
	return out;
}
