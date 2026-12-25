/**
 * sysctl -a · sysctl <키...> · /etc/sysctl.conf(sysctl.d) 읽기 (/server-tools 커널 설정 탭). 정답: tests/fixtures/sysctl/make.sh 가
 * 배포판 다섯(procps-ng 3.3.10·3.3.17·4.0.2·4.0.4, alpine 은 busybox sysctl)에서 docker run --sysctl 로 네트워크 이름공간에 건 값과 같은 순간의 /proc/sys
 *  - 모양은 모두 「키 = 값」 한 줄, 값이 여럿이면 탭으로 (net.ipv4.ip_local_port_range = 40000\t41000)
 *  - sysctl.conf 는 「키=값」 도 되고 # · ; 주석, 앞의 - (없어도 오류 아님) 가 붙는다
 *  - vm.* · fs.* · kernel.pid_max 는 이름공간이 없어 컨테이너가 아니라 호스트(노드) 값이다
 */
import type { Hint } from './gclog';

export type Sysctl = { source: 'all' | 'keys' | 'conf'; values: Map<string, string> };

const TOP = new Set(['abi', 'crypto', 'debug', 'dev', 'fs', 'kernel', 'net', 'sunrpc', 'user', 'vm']);
// 앞의 공백과 - 뒤 공백이 겹치지 않게, 값의 앞뒤 공백은 trim 으로 (공백이 긴 줄에서 정규식이 되짚어 제곱이 되지 않게)
const LINE = /^[ \t]*(?:-[ \t]*)?([a-z][\w-]*(?:[./][\w@:+-]+)+)[ \t]*=(.*)$/;
const COMMENT = /^\s*(?:[#;].*)?$/;

function key(raw: string) {
	const k = raw.replace(/\//g, '.');
	return TOP.has(k.split('.')[0]) ? k : null;
}

export function isSysctl(t: string): boolean {
	let hit = 0;
	let other = 0;
	for (const l of t.split('\n')) {
		if (COMMENT.test(l)) continue;
		const m = LINE.exec(l);
		if (m && key(m[1])) hit++;
		else other++;
	}
	return hit >= 2 && hit >= other * 4;
}

export function parseSysctl(t: string): Sysctl | null {
	if (!isSysctl(t)) return null;
	const values = new Map<string, string>();
	let conf = false;
	for (const l of t.split('\n')) {
		if (COMMENT.test(l)) {
			if (l.trim()) conf = true;
			continue;
		}
		const m = LINE.exec(l);
		const k = m && key(m[1]);
		if (!k) continue;
		if (!/ = /.test(l) || /^\s*-/.test(l)) conf = true;
		values.set(k, m[2].trim().replace(/\s+/g, ' '));
	}
	return { source: conf ? 'conf' : values.size >= 200 ? 'all' : 'keys', values };
}

/** 표에 보일 키: 뜻 · 커널 기본값 */
export const INFO: Record<string, [string, string]> = {
	'net.core.somaxconn': ['listen() backlog 상한 (accept 대기열)', '4096 (커널 5.4 전 128)'],
	'net.ipv4.tcp_max_syn_backlog': ['연결 맺는 중(SYN 받음) 대기열', '메모리에 따라 128~1024 이상'],
	'net.ipv4.tcp_syncookies': ['SYN 대기열이 차면 SYN cookies', '1'],
	'net.ipv4.ip_local_port_range': ['나가는 연결에 쓰는 포트 범위', '32768 60999'],
	'net.ipv4.tcp_tw_reuse': ['TIME_WAIT 포트를 나가는 연결에 다시 씀', '2 (lo 만, 커널 5.7 전 0)'],
	'net.ipv4.tcp_tw_recycle': ['(커널 4.12 에서 없어짐) NAT 뒤 클라이언트를 끊음', '없음'],
	'net.ipv4.tcp_fin_timeout': ['FIN_WAIT_2 로 기다리는 시간 (초)', '60'],
	'net.ipv4.tcp_keepalive_time': ['연결이 놀면 keepalive 를 보내기까지 (초)', '7200'],
	'net.ipv4.tcp_keepalive_intvl': ['keepalive 다시 보내는 간격 (초)', '75'],
	'net.ipv4.tcp_keepalive_probes': ['keepalive 몇 번 답이 없으면 끊나', '9'],
	'net.core.netdev_max_backlog': ['NIC 에서 커널로 넘기기 전 대기열', '1000'],
	'vm.swappiness': ['메모리가 모자랄 때 스왑으로 내보내려는 정도', '60'],
	'vm.overcommit_memory': ['메모리 약속(0 추정 · 1 항상 · 2 비율까지만)', '0'],
	'vm.overcommit_ratio': ['overcommit_memory=2 일 때 RAM 의 몇 %까지', '50'],
	'vm.max_map_count': ['프로세스 하나의 메모리 매핑 수 상한', '65530'],
	'fs.file-max': ['시스템 전체 열린 파일 상한', '메모리에 따라 (보통 매우 큼)'],
	'fs.nr_open': ['프로세스 하나의 nofile 하드 한도가 넘을 수 없는 값', '1048576'],
	'kernel.pid_max': ['PID 상한 (스레드도 PID 를 씀)', '32768 (CPU 32개 넘으면 1024×CPU)'],
	'kernel.threads-max': ['시스템 전체 스레드 상한', '메모리에 따라']
};

const int = (s: Sysctl, k: string) => {
	const v = s.values.get(k);
	return v !== undefined && /^-?\d+$/.test(v) ? Number(v) : null;
};
const fmt = (n: number) => n.toLocaleString('ko-KR');
const CONTAINER = '컨테이너는 docker run --sysctl 키=값 · Kubernetes 는 securityContext.sysctls 로 (net.* 는 그 Pod 의 이름공간만, somaxconn 은 kubelet 에서 허용해야)';

/** 문제 키와 권하는 값 (고치기 설정에 모음) */
export function fixes(s: Sysctl): [string, string][] {
	const out: [string, string][] = [];
	const q = int(s, 'net.core.somaxconn');
	if (q !== null && q < 1024) out.push(['net.core.somaxconn', '4096']);
	const syn = int(s, 'net.ipv4.tcp_max_syn_backlog');
	if (syn !== null && syn < 1024) out.push(['net.ipv4.tcp_max_syn_backlog', '4096']);
	if (int(s, 'net.ipv4.tcp_syncookies') === 0) out.push(['net.ipv4.tcp_syncookies', '1']);
	const pr = portRange(s);
	if (pr && pr[1] - pr[0] + 1 < 16384) out.push(['net.ipv4.ip_local_port_range', '10240 65000']);
	if (int(s, 'net.ipv4.tcp_tw_recycle') === 1) out.push(['net.ipv4.tcp_tw_recycle', '0']);
	const mm = int(s, 'vm.max_map_count');
	if (mm !== null && mm < 262144) out.push(['vm.max_map_count', '262144']);
	const sw = int(s, 'vm.swappiness');
	if (sw !== null && sw >= 30) out.push(['vm.swappiness', '10']);
	return out;
}

function portRange(s: Sysctl): [number, number] | null {
	const m = /^(\d+) (\d+)$/.exec(s.values.get('net.ipv4.ip_local_port_range') ?? '');
	return m ? [+m[1], +m[2]] : null;
}

export function sysctlHints(s: Sysctl): Hint[] {
	const h: Hint[] = [];
	const q = int(s, 'net.core.somaxconn');
	if (q !== null && q < 1024)
		h.push({
			level: 'warning',
			title: `accept 대기열 상한 somaxconn ${fmt(q)}`,
			body: `listen() 에 준 backlog 는 이 값으로 잘립니다 (Tomcat 의 server.tomcat.accept-count 기본 100, Netty SO_BACKLOG 기본 이 값). 순간 몰린 연결이 넘치면 SYN 이 버려져 클라이언트가 1·3·7초 뒤 다시 보냅니다 — netstat -s 의 「times the listen queue of a socket overflowed」 가 늘면 이 때문. 커널 5.4 부터 기본 4096. ${CONTAINER}.`
		});
	const syn = int(s, 'net.ipv4.tcp_max_syn_backlog');
	const cookies = int(s, 'net.ipv4.tcp_syncookies');
	if (syn !== null && syn < 1024) h.push({ level: 'warning', title: `SYN 대기열 tcp_max_syn_backlog ${fmt(syn)}`, body: `연결을 맺는 중인(SYN 받고 ACK 기다리는) 연결 수 상한입니다. 차면 ${cookies === 0 ? 'SYN cookies 가 꺼져 있어 SYN 을 버립니다' : 'SYN cookies 로 넘어갑니다 (창 크기 같은 TCP 옵션 일부를 잃음)'}. somaxconn 과 같이 4096 쯤으로.` });
	if (cookies === 0) h.push({ level: 'warning', title: 'SYN cookies 꺼짐 (tcp_syncookies 0)', body: 'SYN 대기열이 차면 새 연결을 그냥 버립니다. SYN 이 몰리면(재시작 직후·공격) 접속이 안 됩니다. 기본값 1 로.' });
	const pr = portRange(s);
	if (pr) {
		const n = pr[1] - pr[0] + 1;
		const reuse = int(s, 'net.ipv4.tcp_tw_reuse');
		if (n < 16384)
			h.push({
				level: n < 4096 ? 'error' : 'warning',
				title: `나가는 포트 ${fmt(n)}개 (ip_local_port_range ${pr[0]}-${pr[1]})`,
				body: `같은 목적지(IP·포트 하나: DB·Redis·다른 API)로 여는 연결은 이 포트 수를 넘을 수 없고, 닫은 연결은 TIME_WAIT 로 60초 포트를 잡습니다: 연결을 매번 새로 열면 초당 약 ${fmt(Math.floor(n / 60))}개가 한계 (넘으면 「Cannot assign requested address」). 연결 풀(HikariCP·HTTP 클라이언트 keep-alive)을 쓰고, 범위는 10240-65000 쯤으로${reuse === 0 ? '. tcp_tw_reuse 도 0 이라 TIME_WAIT 포트를 다시 쓰지 않습니다 (1 로 하면 나가는 연결에 다시 씀)' : ''}.`
			});
	}
	if (int(s, 'net.ipv4.tcp_tw_recycle') === 1) h.push({ level: 'error', title: 'tcp_tw_recycle 켜짐', body: 'NAT 뒤의 여러 클라이언트(같은 공인 IP)가 타임스탬프 때문에 연결을 거절당합니다. 커널 4.12 에서 없어진 설정이라, 옛 튜닝 문서를 그대로 옮긴 것이면 빼세요.' });
	const ka = int(s, 'net.ipv4.tcp_keepalive_time');
	if (ka !== null && ka > 600)
		h.push({
			level: 'info',
			title: `keepalive 시작 ${fmt(ka)}초`,
			body: `노는 연결에 keepalive 를 ${fmt(ka)}초 뒤에야 보냅니다. 그 사이의 방화벽·NAT·로드밸런서(AWS NLB 350초, Azure LB 4분, GCP 10분)가 노는 연결을 조용히 지우면, DB 연결 풀의 연결이 죽은 줄 모르고 쓰다가 오래 기다리거나 「Connection reset」. 300~600초로 줄이거나 풀에서 먼저 확인(HikariCP keepaliveTime · maxLifetime 을 그 시간보다 짧게). Java 소켓은 SO_KEEPALIVE 를 켠 것에만 적용됩니다.`
		});
	const oc = int(s, 'vm.overcommit_memory');
	if (oc === 2) {
		const ratio = int(s, 'vm.overcommit_ratio');
		h.push({ level: 'warning', title: '메모리 약속 엄격 (overcommit_memory 2)', body: `약속할 수 있는 메모리가 스왑 + RAM 의 ${ratio ?? 50}% 로 묶입니다. JVM 은 -Xmx · 스레드 스택 · 코드 캐시를 미리 크게 예약해서, 실제로 쓰는 양은 적어도 「Cannot allocate memory」·「unable to create native thread」 로 못 뜨거나 스레드를 못 만듭니다. /proc/meminfo 의 CommitLimit · Committed_AS 를 같이 보세요.` });
	}
	const mm = int(s, 'vm.max_map_count');
	if (mm !== null && mm < 262144) h.push({ level: 'info', title: `메모리 매핑 상한 max_map_count ${fmt(mm)}`, body: 'Elasticsearch·OpenSearch 는 262144 이상이어야 뜹니다 (부트스트랩 검사). 스레드가 아주 많은 JVM(스레드마다 스택 가드 매핑)·mmap 을 많이 쓰는 Lucene·Kafka 도 넘으면 「OutOfMemoryError: Map failed」. 이 값은 호스트(노드) 설정입니다.' });
	const sw = int(s, 'vm.swappiness');
	if (sw !== null && sw >= 30) h.push({ level: 'info', title: `swappiness ${sw}`, body: '스왑이 있으면 메모리가 빠듯할 때 JVM 힙 일부가 스왑으로 나가고, GC 가 힙 전체를 훑을 때 그것을 다시 읽느라 멈춤이 수십 배 길어집니다. 서버는 1~10 으로 (스왑이 없으면 상관없음). 이 값은 호스트(노드) 설정입니다.' });
	const fm = int(s, 'fs.file-max');
	if (fm !== null && fm < 100000) h.push({ level: 'warning', title: `시스템 전체 열린 파일 상한 fs.file-max ${fmt(fm)}`, body: '프로세스마다의 nofile(ulimit -n) 을 올려도 시스템 전체가 이 값을 넘으면 「Too many open files in system」(ENFILE). 요즘 커널은 메모리에 따라 아주 크게 잡으니 누가 줄였는지 확인하세요.' });
	const pid = int(s, 'kernel.pid_max');
	if (pid !== null && pid <= 32768) h.push({ level: 'info', title: `PID 상한 kernel.pid_max ${fmt(pid)}`, body: '리눅스에서 스레드도 PID 를 하나씩 씁니다. 스레드 수천 개인 JVM 몇 개면 닿아 「unable to create native thread」. 4194304 까지 올릴 수 있습니다.' });
	if (!h.length) h.push({ level: 'info', title: '눈에 띄는 커널 설정 문제 없음', body: `읽은 키 ${fmt(s.values.size)}개 중 Java 서버에 흔히 걸리는 값(somaxconn · SYN 대기열 · 나가는 포트 범위 · keepalive · overcommit · max_map_count · swappiness · file-max · pid_max)에 걸리는 것이 없습니다.` });
	return h;
}

/** 표: [키, 값, 뜻, 기본값] — INFO 에 있는 키만, INFO 순서로 */
export function keyRows(s: Sysctl): [string, string, string, string][] {
	return Object.entries(INFO)
		.filter(([k]) => s.values.has(k))
		.map(([k, [d, def]]) => [k, s.values.get(k)!, d, def]);
}

/** /etc/sysctl.d/ 에 넣을 고치기 설정 (없으면 '') */
export function fixConf(s: Sysctl): string {
	const f = fixes(s);
	if (!f.length) return '';
	return ['# /etc/sysctl.d/99-server.conf — sudo sysctl --system 으로 적용', ...f.map(([k, v]) => `${k} = ${v}`)].join('\n');
}
