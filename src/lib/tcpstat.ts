/**
 * TCP 통계 읽기: netstat -s (net-tools) · nstat -az (iproute2) · cat /proc/net/snmp /proc/net/netstat.
 * 세 형식을 /proc 이름 (Tcp+RetransSegs → TcpRetransSegs, TcpExt+ListenOverflows → TcpExtListenOverflows: nstat 과 같은 이름) 으로 맞춘다.
 * 정답: tests/fixtures/netstat/make.sh 가 Debian 12, Ubuntu 24.04, Rocky 9, Alpine 3.20, Amazon Linux 2 의 새 네트워크 이름공간에서
 * tcp.py 로 accept 대기열 넘침·읽지 않고 닫기·손실(netem) 을 일으키기 전과 뒤에 찍은 출력. 값은 부팅(이름공간) 뒤 누적이라
 * 조금 뒤 다시 찍은 것과 빼야 「지금」 생기는 일인지 안다 (diff)
 */
import type { Hint } from './gclog';

export type TcpStat = { source: 'netstat' | 'nstat' | 'proc'; values: Map<string, number> };

// netstat -s 의 문장 → 카운터 (net-tools statistics.c. 「%llu 」 뒤 문장, 대소문자 그대로). 표에 없는 카운터는 「Name: 값」 으로 나온다
export const PHRASE: Record<string, Record<string, string>> = {
	Tcp: {
		'active connection openings': 'ActiveOpens',
		'active connections openings': 'ActiveOpens',
		'passive connection openings': 'PassiveOpens',
		'failed connection attempts': 'AttemptFails',
		'connection resets received': 'EstabResets',
		'connections established': 'CurrEstab',
		'segments received': 'InSegs',
		'segments sent out': 'OutSegs',
		'segments send out': 'OutSegs',
		'segments retransmitted': 'RetransSegs',
		'segments retransmited': 'RetransSegs',
		'bad segments received': 'InErrs',
		'bad segments received.': 'InErrs',
		'resets sent': 'OutRsts'
	},
	TcpExt: {
		'SYN cookies sent': 'SyncookiesSent',
		'SYN cookies received': 'SyncookiesRecv',
		'invalid SYN cookies received': 'SyncookiesFailed',
		'resets received for embryonic SYN_RECV sockets': 'EmbryonicRsts',
		'packets pruned from receive queue because of socket buffer overrun': 'PruneCalled',
		'packets pruned from receive queue': 'RcvPruned',
		'packets dropped from out-of-order queue because of socket buffer overrun': 'OfoPruned',
		'ICMP packets dropped because they were out-of-window': 'OutOfWindowIcmps',
		'ICMP packets dropped because socket was locked': 'LockDroppedIcmps',
		'TCP sockets finished time wait in fast timer': 'TW',
		'time wait sockets recycled by time stamp': 'TWRecycled',
		'TCP sockets finished time wait in slow timer': 'TWKilled',
		'passive connections rejected because of time stamp': 'PAWSPassive',
		'active connections rejected because of time stamp': 'PAWSActive',
		'packets rejects in established connections because of timestamp': 'PAWSEstab',
		'packets rejected in established connections because of timestamp': 'PAWSEstab',
		'delayed acks sent': 'DelayedACKs',
		'delayed acks further delayed because of locked socket': 'DelayedACKLocked',
		'times the listen queue of a socket overflowed': 'ListenOverflows',
		'SYNs to LISTEN sockets dropped': 'ListenDrops',
		'SYNs to LISTEN sockets ignored': 'ListenDrops',
		'packets directly queued to recvmsg prequeue.': 'TCPPrequeued',
		'packet headers predicted': 'TCPHPHits',
		'acknowledgments not containing data payload received': 'TCPPureAcks',
		'predicted acknowledgments': 'TCPHPAcks',
		'times recovered from packet loss due to fast retransmit': 'TCPRenoRecovery',
		'times recovered from packet loss by selective acknowledgements': 'TCPSackRecovery',
		'congestion windows fully recovered without slow start': 'TCPFullUndo',
		'congestion windows partially recovered using Hoe heuristic': 'TCPPartialUndo',
		'congestion windows recovered without slow start by DSACK': 'TCPDSACKUndo',
		'congestion windows recovered without slow start after partial ack': 'TCPLossUndo',
		'fast retransmits': 'TCPFastRetrans',
		'forward retransmits': 'TCPForwardRetrans',
		'retransmits in slow start': 'TCPSlowStartRetrans',
		'other TCP timeouts': 'TCPTimeouts',
		'SACK retransmits failed': 'TCPSackFailures',
		'times receiver scheduled too late for direct processing': 'TCPSchedulerFailed',
		'packets collapsed in receive queue due to low socket buffer': 'TCPRcvCollapsed',
		'DSACKs sent for old packets': 'TCPDSACKOldSent',
		'DSACKs sent for out of order packets': 'TCPDSACKOfoSent',
		'DSACKs received': 'TCPDSACKRecv',
		'DSACKs for out of order packets received': 'TCPDSACKOfoRecv',
		'connections reset due to unexpected SYN': 'TCPAbortOnSyn',
		'connections reset due to unexpected data': 'TCPAbortOnData',
		'connections reset due to early user close': 'TCPAbortOnClose',
		'connections aborted due to memory pressure': 'TCPAbortOnMemory',
		'connections aborted due to timeout': 'TCPAbortOnTimeout',
		'connections aborted after user close in linger timeout': 'TCPAbortOnLinger',
		'times unable to send RST due to no memory': 'TCPAbortFailed',
		'TCP ran low on memory': 'TCPMemoryPressures',
		'TCP data loss events': 'TCPLoss',
		'timeouts after SACK recovery': 'TCPSackRecoveryFail',
		'timeouts in loss state': 'TCPLossFailures',
		'fast retransmits failed': 'TCPFastRetransFail'
	},
	Udp: {
		'packets received': 'InDatagrams',
		'packets to unknown port received': 'NoPorts',
		'packets to unknown port received.': 'NoPorts',
		'packet receive errors': 'InErrors',
		'packets sent': 'OutDatagrams',
		'receive buffer errors': 'RcvbufErrors',
		'send buffer errors': 'SndbufErrors'
	}
};
const SECTIONS = new Set(['Ip', 'Icmp', 'IcmpMsg', 'Tcp', 'Udp', 'UdpLite', 'TcpExt', 'IpExt', 'MPTcpExt', 'Sctp', 'TlsExt', 'Ip6', 'Icmp6', 'Udp6', 'UdpLite6']);

export function isTcpStat(text: string): boolean {
	const t = text.slice(0, 200000);
	// netstat -s: Tcp: 절과 그 아래 문장 · nstat: #kernel 과 Tcp… 이름 · /proc: 「TcpExt: SyncookiesSent …」 머리 줄
	return (/^Tcp:\s*$/m.test(t) && /^\s+\d+ (?:active connection|segments (?:received|sent out|retransmit))/m.test(t)) || (/^#kernel\s*$/m.test(t) && /^Tcp(?:Ext)?[A-Z]\w*\s+\d+/m.test(t)) || /^TcpExt: SyncookiesSent /m.test(t);
}

function fromProc(lines: string[]): Map<string, number> {
	const v = new Map<string, number>();
	for (let i = 0; i + 1 < lines.length; i++) {
		const h = /^(\w+): ([A-Za-z]\w*(?: [A-Za-z]\w*)*)\s*$/.exec(lines[i]);
		const n = h && new RegExp(`^${h[1]}: (-?\\d+(?: -?\\d+)*)\\s*$`).exec(lines[i + 1]);
		if (!h || !n) continue;
		const names = h[2].split(' ');
		const nums = n[1].split(' ');
		names.forEach((k, j) => nums[j] !== undefined && v.set(h[1] + k, Number(nums[j])));
		i++;
	}
	return v;
}

function fromNstat(lines: string[]): Map<string, number> {
	const v = new Map<string, number>();
	for (const l of lines) {
		const m = /^([A-Z][A-Za-z0-9]*)\s+(\d+)(?:\s+[\d.]+)?\s*$/.exec(l);
		if (m) v.set(m[1], Number(m[2]));
	}
	return v;
}

function fromNetstat(lines: string[]): Map<string, number> {
	const v = new Map<string, number>();
	let sec = '';
	for (const l of lines) {
		const s = /^(\w+):\s*$/.exec(l);
		if (s && SECTIONS.has(s[1])) {
			sec = s[1];
			continue;
		}
		if (!sec) continue;
		const t = l.trim();
		// 「Name: 값」 (표에 없는 카운터, 새 net-tools 는 TcpExt 의 많은 값을 이렇게)
		let m = /^([A-Za-z][\w]*): (\d+)$/.exec(t);
		if (m) {
			v.set(sec + m[1], Number(m[2]));
			continue;
		}
		m = /^(\d+) (.+)$/.exec(t);
		if (m) {
			const k = PHRASE[sec]?.[m[2]];
			if (k) v.set(sec + k, Number(m[1]));
		}
	}
	return v;
}

export function parseTcpStat(text: string): TcpStat | null {
	const lines = text.replace(/\r/g, '').split('\n');
	const head = text.slice(0, 200000);
	const source: TcpStat['source'] = /^TcpExt: SyncookiesSent /m.test(head) ? 'proc' : /^#kernel\s*$/m.test(head) ? 'nstat' : 'netstat';
	const values = source === 'proc' ? fromProc(lines) : source === 'nstat' ? fromNstat(lines) : fromNetstat(lines);
	if (![...values.keys()].some((k) => k.startsWith('Tcp'))) return null;
	return { source, values };
}

/** after − before (재부팅·이름공간이 바뀌어 줄었으면 after 그대로) */
export function diffTcpStat(before: TcpStat, after: TcpStat): TcpStat {
	const values = new Map<string, number>();
	for (const [k, a] of after.values) {
		const b = before.values.get(k);
		// CurrEstab 은 지금 값 (누적이 아님)
		values.set(k, k === 'TcpCurrEstab' || b === undefined || b > a ? a : a - b);
	}
	return { source: after.source, values };
}

const n = (s: TcpStat, k: string) => s.values.get(k) ?? 0;
const f = (x: number) => x.toLocaleString('ko-KR');
const pct = (a: number, b: number) => `${((a / b) * 100).toFixed(a / b >= 0.1 ? 0 : 1)}%`;

/** diff: 두 스냅숏의 차이면 true (「그 사이에」 라고 말한다), 아니면 부팅 뒤 누적 */
export function tcpStatHints(s: TcpStat, diff = false): Hint[] {
	const out: Hint[] = [];
	const since = diff ? '두 번 찍은 사이에' : '부팅(이름공간이 생긴) 뒤 누적으로';
	const later = diff ? '' : ' 누적 값이라 언제 생긴 일인지 모릅니다: 조금 뒤 다시 찍어 「이전」 칸에 넣으면 그 사이 늘어난 만큼만 봅니다.';
	const over = n(s, 'TcpExtListenOverflows');
	const drops = n(s, 'TcpExtListenDrops');
	if (over || drops)
		out.push({
			level: diff || over >= 1000 ? 'error' : 'warning',
			title: `accept 대기열 넘침 ${f(over)}번 (버린 SYN ${f(drops)}개)`,
			body: `${since} LISTEN 소켓의 accept 대기열(backlog)이 가득 차 새 연결을 버렸습니다. 앱이 accept 를 늦게 하거나 (작업 스레드가 모두 바쁨: Tomcat maxThreads·acceptCount, Netty·Undertow 의 worker) backlog 가 작습니다 (listen(backlog) 과 net.core.somaxconn 중 작은 값). 클라이언트는 SYN 을 다시 보내 1·3·7초씩 늦어지거나 연결 시간 초과가 납니다. ss -lnt 에서 LISTEN 줄의 Recv-Q 가 Send-Q(backlog) 에 닿는지 보세요.${later}`
		});
	const ck = n(s, 'TcpExtSyncookiesSent');
	if (ck) out.push({ level: 'warning', title: `SYN cookies ${f(ck)}번 보냄`, body: `${since} SYN 대기열(net.ipv4.tcp_max_syn_backlog) 이 가득 차 커널이 SYN cookie 로 답했습니다. SYN flood 이거나 연결 요청이 몰렸습니다. cookie 로 맺은 연결은 창 크기 조정 같은 옵션을 잃을 수 있습니다.` });
	const outSegs = n(s, 'TcpOutSegs');
	const re = n(s, 'TcpRetransSegs');
	// OutSegs 에는 재전송이 들어가지 않는다 (커널 tcp_transmit_skb 의 OUTSEGS 는 처음 보낸 것만): 모두 보낸 것 = OutSegs + RetransSegs
	const sent = outSegs + re;
	if (sent >= 100 && re / sent >= 0.01) {
		const syn = n(s, 'TcpExtTCPSynRetrans');
		out.push({
			level: re / sent >= 0.05 ? 'error' : 'warning',
			title: `재전송 ${pct(re, sent)} (보낸 세그먼트 ${f(sent)}개 중 ${f(re)}개)`,
			body: `${since} 보낸 세그먼트 중 다시 보낸 비율입니다. 1% 를 넘으면 망에서 패킷이 버려지고 있습니다 (혼잡·NIC·MTU·방화벽). ${syn ? `그중 SYN 재전송 ${f(syn)}번: 상대가 연결 요청에 답하지 않았습니다 (상대 accept 대기열 넘침·방화벽·없는 주소). ` : ''}시간 초과로 다시 보낸 것 ${f(n(s, 'TcpExtTCPTimeouts'))}번, 빠른 재전송 ${f(n(s, 'TcpExtTCPFastRetrans'))}번. ss -ti 로 연결마다 retrans·rtt 를 보세요.`
		});
	} else if (n(s, 'TcpExtTCPSynRetrans') >= 10)
		out.push({ level: 'warning', title: `SYN 재전송 ${f(n(s, 'TcpExtTCPSynRetrans'))}번`, body: `${since} 연결 요청(SYN) 에 상대가 답하지 않아 다시 보냈습니다. 상대 서버의 accept 대기열 넘침·방화벽 DROP·없는 주소를 보세요.` });
	const onClose = n(s, 'TcpExtTCPAbortOnClose');
	if (onClose)
		out.push({ level: 'info', title: `읽지 않은 데이터를 두고 닫아 RST ${f(onClose)}번`, body: `${since} 앱이 받은 데이터를 다 읽지 않고 소켓을 닫아 커널이 FIN 대신 RST 를 보냈습니다 (TCPAbortOnClose). 상대는 「Connection reset by peer」 를 봅니다. HTTP 서버가 요청 본문을 다 읽지 않고 응답하고 닫을 때 흔합니다.` });
	const onData = n(s, 'TcpExtTCPAbortOnData');
	if (onData) out.push({ level: 'info', title: `닫은 뒤 데이터가 와서 RST ${f(onData)}번`, body: `${since} 이쪽이 닫은(또는 닫는 중인) 연결에 상대가 데이터를 더 보내 RST 로 끊었습니다 (TCPAbortOnData). keep-alive 연결을 한쪽이 먼저 닫을 때 생깁니다.` });
	const onTimeout = n(s, 'TcpExtTCPAbortOnTimeout');
	if (onTimeout) out.push({ level: 'warning', title: `재전송 끝에 포기한 연결 ${f(onTimeout)}개`, body: `${since} 상대가 끝내 답하지 않아 커널이 연결을 끊었습니다 (net.ipv4.tcp_retries2, 기본 약 15분). 상대가 사라졌거나 사이의 장비가 연결을 잊었습니다.` });
	const mem = n(s, 'TcpExtTCPAbortOnMemory') + n(s, 'TcpExtTCPMemoryPressures');
	if (mem) out.push({ level: 'error', title: `TCP 메모리 부족 ${f(mem)}번`, body: `${since} TCP 전체 메모리(net.ipv4.tcp_mem) 한도에 닿아 연결을 끊거나 줄였습니다. 소켓이 너무 많거나 버퍼가 커서 쌓였습니다.` });
	const prune = n(s, 'TcpExtPruneCalled') + n(s, 'TcpExtRcvPruned') + n(s, 'TcpExtOfoPruned') + n(s, 'TcpExtTCPRcvCollapsed');
	if (prune) out.push({ level: 'warning', title: `받기 버퍼가 모자라 정리 ${f(prune)}번`, body: `${since} 앱이 읽는 속도보다 빨리 데이터가 와서 커널이 받기 대기열을 줄이거나 버렸습니다 (PruneCalled·RcvPruned·OfoPruned·TCPRcvCollapsed). 앱이 소켓을 늦게 읽습니다 (GC 멈춤·바쁜 스레드), 또는 net.ipv4.tcp_rmem 이 작습니다.` });
	const back = n(s, 'TcpExtTCPBacklogDrop');
	if (back) out.push({ level: 'warning', title: `소켓 backlog 에서 버린 패킷 ${f(back)}개`, body: `${since} 앱이 소켓을 잡고 있는 동안 들어온 패킷이 쌓일 자리(sk_backlog) 가 넘쳤습니다. 받는 쪽이 바쁩니다.` });
	const bad = n(s, 'TcpInErrs') + n(s, 'TcpInCsumErrors');
	if (bad) out.push({ level: 'warning', title: `잘못된 세그먼트 ${f(bad)}개`, body: `${since} 체크섬이 틀리거나 망가진 TCP 세그먼트를 받았습니다 (InErrs·InCsumErrors). NIC·케이블·드라이버(오프로드) 를 보세요.` });
	const udpBuf = n(s, 'UdpRcvbufErrors');
	if (udpBuf) out.push({ level: 'warning', title: `UDP 받기 버퍼 넘침 ${f(udpBuf)}번`, body: `${since} UDP 소켓의 받기 버퍼가 가득 차 데이터그램을 버렸습니다 (DNS·syslog·StatsD 수신 서버에서 흔함). net.core.rmem_max·SO_RCVBUF 를 키우거나 더 빨리 읽으세요.` });
	if (!out.length) out.push({ level: 'info', title: '눈에 띄는 TCP 문제 없음', body: `${since} accept 대기열 넘침·SYN cookies·재전송 1% 넘음·메모리 부족·받기 버퍼 정리가 없습니다.${later}` });
	return out;
}

/** 표에 보일 주요 값: [이름, 값, 설명] */
export function keyRows(s: TcpStat): [string, number, string][] {
	const rows: [string, string][] = [
		['TcpActiveOpens', '이쪽에서 맺은 연결'],
		['TcpPassiveOpens', '받은 연결'],
		['TcpAttemptFails', '맺기 실패'],
		['TcpEstabResets', '맺은 뒤 RST 로 끊김'],
		['TcpCurrEstab', '지금 ESTABLISHED (누적 아님)'],
		['TcpInSegs', '받은 세그먼트'],
		['TcpOutSegs', '보낸 세그먼트'],
		['TcpRetransSegs', '재전송한 세그먼트'],
		['TcpOutRsts', '보낸 RST'],
		['TcpExtListenOverflows', 'accept 대기열 넘침'],
		['TcpExtListenDrops', 'LISTEN 에서 버린 SYN'],
		['TcpExtSyncookiesSent', 'SYN cookie 보냄'],
		['TcpExtTCPSynRetrans', 'SYN 재전송'],
		['TcpExtTCPTimeouts', '시간 초과 재전송'],
		['TcpExtTCPAbortOnClose', '읽지 않고 닫아 RST'],
		['TcpExtTCPAbortOnData', '닫은 뒤 데이터 와서 RST'],
		['TcpExtTCPAbortOnTimeout', '재전송 끝에 포기'],
		['TcpExtPruneCalled', '받기 버퍼 정리'],
		['UdpRcvbufErrors', 'UDP 받기 버퍼 넘침']
	];
	return rows.filter(([k]) => s.values.has(k)).map(([k, d]) => [k, n(s, k), d]);
}
