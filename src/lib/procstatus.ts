/**
 * /proc/<pid>/status 읽기 (/server-tools 프로세스 상세 탭). 정답: tests/fixtures/procstatus/make.sh 가
 * Temurin 21 (스레드 500개 · --cpuset-cpus 0, 한가한 것) 과 거두지 않은 좀비 자식에서 같은 순간에 센 task 수·nproc
 *  - 「키:\t값」 줄, 크기는 kB (1024 바이트)
 *  - Threads 는 /proc/<pid>/task 의 수와 같다 (513 = 만든 500 + JVM 의 GC·JIT·Finalizer 같은 것)
 *  - Cpus_allowed_list 는 nproc 과 같고 JVM 도 이것을 CPU 수로 본다 (CPU 하나면 SerialGC)
 *  - voluntary·nonvoluntary_ctxt_switches 는 프로세스가 아니라 메인 스레드 하나의 값이라 알림에 쓰지 않는다
 */
import type { Hint } from './gclog';
import { fmtBytes } from './linuxdisk';

export type ProcStatus = {
	name: string;
	state: string;
	pid?: number;
	ppid?: number;
	/** 컨테이너 안팎의 PID (바깥 → 안) */
	nspid: number[];
	threads?: number;
	/** 바이트 */
	mem: Partial<Record<MemKey, number>>;
	cpus?: number;
	cpuList?: string;
	fields: Map<string, string>;
};
export type MemKey = 'VmPeak' | 'VmSize' | 'VmHWM' | 'VmRSS' | 'RssAnon' | 'RssFile' | 'RssShmem' | 'VmData' | 'VmStk' | 'VmSwap' | 'VmLck' | 'VmPTE';
const MEM: MemKey[] = ['VmPeak', 'VmSize', 'VmHWM', 'VmRSS', 'RssAnon', 'RssFile', 'RssShmem', 'VmData', 'VmStk', 'VmSwap', 'VmLck', 'VmPTE'];
const LINE = /^([A-Za-z_][\w()]*):[ \t]*(.*)$/;

export function isProcStatus(t: string): boolean {
	return /^Name:\s/m.test(t) && /^State:\s+[RSDZTtXIWPK] \(/m.test(t) && /^(?:Tgid|Pid|PPid):\s+\d/m.test(t);
}

/** 「0-3,8,10-11」 → CPU 수 */
export function countCpus(list: string): number | undefined {
	if (!/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(list)) return undefined;
	let n = 0;
	for (const part of list.split(',')) {
		const [a, b] = part.split('-').map(Number);
		n += b === undefined ? 1 : b - a + 1;
	}
	return n;
}

export function parseProcStatus(t: string): ProcStatus | null {
	if (!isProcStatus(t)) return null;
	const fields = new Map<string, string>();
	for (const l of t.split('\n')) {
		const m = LINE.exec(l);
		if (m && !fields.has(m[1])) fields.set(m[1], m[2].trim());
	}
	const int = (k: string) => (/^\d+$/.test(fields.get(k) ?? '') ? Number(fields.get(k)) : undefined);
	const mem: ProcStatus['mem'] = {};
	for (const k of MEM) {
		const m = /^(\d+) kB$/.exec(fields.get(k) ?? '');
		if (m) mem[k] = Number(m[1]) * 1024;
	}
	const cpuList = fields.get('Cpus_allowed_list');
	return {
		name: fields.get('Name') ?? '',
		state: fields.get('State') ?? '',
		pid: int('Pid'),
		ppid: int('PPid'),
		nspid: (fields.get('NSpid') ?? '').split(/\s+/).filter((x) => /^\d+$/.test(x)).map(Number),
		threads: int('Threads'),
		mem,
		cpus: cpuList ? countCpus(cpuList) : undefined,
		cpuList,
		fields
	};
}

const fmt = (n: number) => n.toLocaleString('ko-KR');
const isJava = (p: ProcStatus) => /^java$/i.test(p.name);

export function procStatusHints(p: ProcStatus): Hint[] {
	const h: Hint[] = [];
	const st = p.state.charAt(0);
	if (st === 'Z')
		h.push({
			level: 'warning',
			title: `좀비 프로세스 (${p.name}, 부모 PID ${p.ppid ?? '?'} 가 거두지 않음)`,
			body: '이미 끝났는데 부모가 wait() 로 거두지 않아 PID 하나를 잡고 있습니다. 쌓이면 PID 한도(pids.max · kernel.pid_max)에 닿습니다. Java 면 ProcessBuilder·Runtime.exec 로 띄운 뒤 waitFor() 를 하지 않은 것, 컨테이너면 PID 1 이 자식을 거두지 않는 것 (docker run --init · tini · Kubernetes 는 init 이 있는 이미지). 좀비 자체는 kill 로 없어지지 않고 부모를 고치거나 끝내야 합니다.'
		});
	else if (st === 'D') h.push({ level: 'warning', title: '디스크 대기 (State D, 끊을 수 없는 잠)', body: 'I/O(디스크·NFS)가 끝나기를 기다리며 시그널도 받지 않는 상태입니다. 오래 이러면 저장 장치나 NFS 서버가 응답하지 않는 것 — load average 가 올라가고 kill -9 도 듣지 않습니다. iostat 탭으로 장치를 보세요.' });
	else if (st === 'T' || st === 't') h.push({ level: 'info', title: `멈춘 프로세스 (State ${p.state})`, body: 'SIGSTOP·Ctrl+Z·디버거(ptrace)로 멈춰 있습니다. kill -CONT 로 다시 돌립니다.' });
	const sw = p.mem.VmSwap;
	if (sw)
		h.push({
			level: 'warning',
			title: `스왑으로 나간 메모리 ${fmtBytes(sw)}`,
			body: `${isJava(p) ? 'JVM 힙 일부가 스왑에 있으면 GC 가 힙을 훑을 때 그것을 다시 읽느라 멈춤이 수십 배 길어집니다. ' : ''}메모리가 모자랐다는 뜻입니다: 힙(-Xmx)을 줄이거나 메모리를 늘리고, 서버는 vm.swappiness 를 1~10 으로 (커널 설정 탭).`
		});
	const th = p.threads;
	if (th !== undefined && th >= 500)
		h.push({
			level: th >= 2000 ? 'warning' : 'info',
			title: `스레드 ${fmt(th)}개`,
			body: `스레드마다 스택(기본 -Xss 1MiB 예약, 실제로 쓰는 만큼만 RSS)과 PID 하나를 씁니다. 스레드 풀이 끝없이 늘지 않는지 (Tomcat server.tomcat.threads.max 기본 200 · @Async · newCachedThreadPool), 스레드 덤프로 이름별로 세어 보세요. 한도는 ulimit -u · pids.max (한도 탭 · 컨테이너 한도 탭).${isJava(p) ? ' 기다림이 많은 일이면 JDK 21 가상 스레드도 방법입니다.' : ''}`
		});
	if (p.cpus === 1 && st !== 'Z')
		h.push({
			level: 'info',
			title: `CPU 하나에 묶임 (Cpus_allowed_list ${p.cpuList})`,
			body: `taskset·--cpuset-cpus·Kubernetes CPU 관리자로 CPU 하나에서만 돕니다.${isJava(p) ? ' JVM 은 이것을 CPU 수로 봐서 SerialGC 를 고르고 GC·JIT 스레드도 하나씩입니다 (-XX:ActiveProcessorCount 로 바꿀 수 있음).' : ''}`
		});
	if (!h.length) h.push({ level: 'info', title: '눈에 띄는 문제 없음', body: `${p.name} (PID ${p.pid ?? '?'}): 좀비·디스크 대기·스왑·스레드 수·CPU 묶임에 걸리는 것이 없습니다.` });
	return h;
}

/** 표: [항목, 값] */
export function statusRows(p: ProcStatus): [string, string][] {
	const r: [string, string][] = [['프로세스', `${p.name} · PID ${p.pid ?? '?'}${p.nspid.length > 1 ? ` (컨테이너 안 ${p.nspid.at(-1)})` : ''} · 부모 ${p.ppid ?? '?'}`], ['상태', p.state]];
	if (p.threads !== undefined) r.push(['스레드', fmt(p.threads)]);
	const m = p.mem;
	if (m.VmRSS !== undefined) r.push(['상주 메모리 (VmRSS) · 최고 (VmHWM)', `${fmtBytes(m.VmRSS)}${m.VmHWM !== undefined ? ` · ${fmtBytes(m.VmHWM)}` : ''}`]);
	if (m.RssAnon !== undefined) r.push(['  익명 (힙·스택·malloc) · 파일 (jar·.so) · 공유', `${fmtBytes(m.RssAnon)} · ${fmtBytes(m.RssFile ?? 0)} · ${fmtBytes(m.RssShmem ?? 0)}`]);
	if (m.VmSwap !== undefined) r.push(['스왑 (VmSwap)', fmtBytes(m.VmSwap)]);
	if (m.VmSize !== undefined) r.push(['가상 메모리 (VmSize, 예약 포함)', fmtBytes(m.VmSize)]);
	if (p.cpuList) r.push(['쓸 수 있는 CPU (Cpus_allowed_list)', `${p.cpuList}${p.cpus !== undefined ? ` (${p.cpus}개)` : ''}`]);
	return r;
}
