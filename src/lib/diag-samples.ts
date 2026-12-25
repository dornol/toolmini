/**
 * 붙여 넣기 진단 탭의 「예시」: 정답 자료(tests/fixtures, 실제 도구로 찍은 출력)를 그대로 읽는다 (누를 때만 불러온다: 페이지 첫 로딩에 안 실림).
 * 열쇠는 홈 추천이 보내는 탭(target) 이름: tests/unit/diag-samples.test.mjs 가 예시마다 홈 감지가 그 탭으로 보내는지 본다
 */
type Load = () => Promise<{ default: string }>;
export const SAMPLES = {
	mem: () => import('../../tests/fixtures/linuxmem/ubuntu-24.04.free-m.txt?raw'),
	disk: () => import('../../tests/fixtures/df/ubuntu-20.04.df-h.txt?raw'),
	limits: () => import('../../tests/fixtures/ulimit/dash.ulimit-a.txt?raw'),
	vmstat: () => import('../../tests/fixtures/vmstat/ubuntu-24.04.txt?raw'),
	top: () => import('../../tests/fixtures/top/ubuntu-24.04.txt?raw'),
	iostat: () => import('../../tests/fixtures/iostat/ubuntu-24.04.xz.txt?raw'),
	sockets: () => import('../../tests/fixtures/sockets/rocky-9.ss-tanp.txt?raw'),
	procstatus: () => import('../../tests/fixtures/procstatus/threads.status.txt?raw'),
	cgroup: () => import('../../tests/fixtures/cgroup/throttle.grep.txt?raw'),
	sysctl: () => import('../../tests/fixtures/sysctl/debian-12.bad.sysctl-a.txt?raw'),
	tcpstat: () => import('../../tests/fixtures/netstat/debian-12.overflow.netstat-s.txt?raw'),
	oom: () => import('../../tests/fixtures/oomkill/java-xmx.dmesg-T.txt?raw'),
	svc: () => import('../../tests/fixtures/systemctl/ubuntu-24.04.many.txt?raw'),
	lsof: () => import('../../tests/fixtures/lsof/rocky-9.lsof-nP.txt?raw'),
	ps: () => import('../../tests/fixtures/dockerps/ps.txt?raw'),
	errlog: () => import('../../tests/fixtures/nginxerr/nginx-1.28-debian.error.txt?raw')
} satisfies Record<string, Load>;
export type SampleKey = keyof typeof SAMPLES;
