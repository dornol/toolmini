/**
 * top -b 읽기 (procps-ng 와 busybox): 부하(load average)·작업 수·CPU·메모리·프로세스 목록.
 * 정답: tests/fixtures/top/make.sh 가 Debian 12, Ubuntu 24.04, Rocky 9, Amazon Linux 2, Alpine(procps·busybox) 에서
 * yes 2개·좀비 1개·sleep 을 띄우고 찍은 top -b -n 1 · -n 2 -d 1 과 같은 순간의 ps -eo pid,stat,comm
 *  - procps: 화면마다 「top - … load average: a, b, c」 「Tasks: …」 「%Cpu(s): …」 「MiB Mem : …」 (Amazon Linux 2 는 KiB) 와 PID 표.
 *    %CPU 는 코어 하나가 100% (yes 가 100.0)
 *  - busybox: 「Mem: …K used, …K free, …」 「CPU: 15% usr …」 「Load average: a b c r/t last」 와 PID PPID … STAT 표. 작업 수 줄이 없다.
 *    %CPU 는 전체 CPU 가 100% (12코어에서 yes 가 8%)
 *  - 여러 화면(-n 2)이면 마지막이 지금 상태 (procps 의 첫 화면 %Cpu(s) 는 아주 짧은 순간)
 */
import type { Hint } from './gclog';

export type TopProc = { pid: number; ppid?: number; user: string; state: string; cpu: number; mem: number | null; res: number | null; command: string };
export type Top = {
	flavor: 'procps' | 'busybox';
	screens: number;
	load: [number, number, number];
	tasks: { total: number; running: number; sleeping: number; stopped: number; zombie: number };
	cpu: { us: number; sy: number; ni: number; id: number; wa: number; st: number | null };
	/** 바이트 */
	mem: { total: number; free: number; used: number; cache: number; avail: number | null } | null;
	swap: { total: number; used: number } | null;
	procs: TopProc[];
};

const UNIT: Record<string, number> = { KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4, PiB: 1024 ** 5, EiB: 1024 ** 6 };
/** RES 칸: KiB 숫자, 또는 1.2m·3.4g (-e 로 단위를 바꾼 것) */
export function resBytes(s: string): number | null {
	const m = /^(\d+(?:\.\d+)?)([kmgtp])?$/i.exec(s);
	if (!m) return null;
	return Math.round(+m[1] * 1024 ** (1 + 'kmgtp'.indexOf((m[2] ?? 'k').toLowerCase())));
}

const PROCPS_HEAD = /^top - [\d:]+ +up .*load average: /;
const BB_LOAD = /^Load average: ([\d.]+) ([\d.]+) ([\d.]+) \d+\/\d+ \d+/;

export function isTop(text: string): boolean {
	const head = text.slice(0, 3000);
	return /^top - [\d:]+ +up .*load average: [\d.]+, [\d.]+, [\d.]+\s*$/m.test(head) || (/^Mem: \d+K used, \d+K free/m.test(head) && BB_LOAD.test(head.split('\n').find((l) => l.startsWith('Load average:')) ?? ''));
}

function lastScreen(lines: string[], start: RegExp): string[] {
	let at = -1;
	lines.forEach((l, i) => {
		if (start.test(l)) at = i;
	});
	return at < 0 ? [] : lines.slice(at);
}

export function parseTop(text: string): Top | null {
	const all = text.split(/\r?\n/).filter((l) => l.length <= 2000);
	if (all.some((l) => PROCPS_HEAD.test(l))) return parseProcps(all);
	if (all.some((l) => /^Mem: \d+K used/.test(l))) return parseBusybox(all);
	return null;
}

function parseProcps(all: string[]): Top | null {
	const screens = all.filter((l) => PROCPS_HEAD.test(l)).length;
	const L = lastScreen(all, PROCPS_HEAD);
	const ld = /load average: ([\d.]+), ([\d.]+), ([\d.]+)/.exec(L[0]);
	const tk = L.map((l) => /^Tasks:\s*(\d+) total,\s*(\d+) running,\s*(\d+) sleeping,\s*(\d+) stopped,\s*(\d+) zombie/.exec(l)).find(Boolean);
	if (!ld || !tk) return null;
	const cl = L.find((l) => /^%Cpu\(s\):/.test(l)) ?? '';
	const pct = (k: string) => {
		const m = new RegExp(`([\\d.]+)\\s*${k}\\b`).exec(cl);
		return m ? +m[1] : null;
	};
	const ml = L.map((l) => /^(\w+) Mem :\s*([\d.]+) total,\s*([\d.]+) free,\s*([\d.]+) used,\s*([\d.]+) buff\/cache/.exec(l)).find(Boolean);
	const sl = L.map((l) => /^(\w+) Swap:\s*([\d.]+) total,\s*([\d.]+) free,\s*([\d.]+) used\.\s*([\d.]+) avail Mem/.exec(l)).find(Boolean);
	const u = (ml && UNIT[ml[1]]) || 1;
	const b = (x: string) => Math.round(+x * u);
	const hi = L.findIndex((l) => /^\s*PID\s+USER\s/.test(l));
	const cols = hi < 0 ? [] : L[hi].trim().split(/\s+/);
	const at = (c: string) => cols.indexOf(c);
	const procs: TopProc[] = [];
	// 머리 줄이 잘려 S·%CPU 칸이 없으면 표는 읽지 않는다 (없는 칸을 읽으면 상태가 비어 알림이 죽는다)
	if (hi >= 0 && at('S') >= 0 && at('%CPU') >= 0)
		for (const l of L.slice(hi + 1)) {
			const p = l.trim().split(/\s+/);
			if (p.length < cols.length || !/^\d+$/.test(p[0])) continue;
			procs.push({
				pid: +p[0],
				user: p[at('USER')],
				state: p[at('S')],
				cpu: +p[at('%CPU')],
				mem: at('%MEM') >= 0 ? +p[at('%MEM')] : null,
				res: at('RES') >= 0 ? resBytes(p[at('RES')]) : null,
				command: p.slice(cols.length - 1).join(' ')
			});
		}
	return {
		flavor: 'procps',
		screens,
		load: [+ld[1], +ld[2], +ld[3]],
		tasks: { total: +tk[1], running: +tk[2], sleeping: +tk[3], stopped: +tk[4], zombie: +tk[5] },
		cpu: { us: pct('us') ?? 0, sy: pct('sy') ?? 0, ni: pct('ni') ?? 0, id: pct('id') ?? 0, wa: pct('wa') ?? 0, st: pct('st') },
		mem: ml ? { total: b(ml[2]), free: b(ml[3]), used: b(ml[4]), cache: b(ml[5]), avail: sl ? b(sl[5]) : null } : null,
		swap: sl ? { total: b(sl[2]), used: b(sl[4]) } : null,
		procs
	};
}

function parseBusybox(all: string[]): Top | null {
	const screens = all.filter((l) => /^Mem: \d+K used/.test(l)).length;
	const L = lastScreen(all, /^Mem: \d+K used/);
	const mm = /^Mem: (\d+)K used, (\d+)K free, (\d+)K shrd, (\d+)K buff, (\d+)K cached/.exec(L[0]);
	const ld = L.map((l) => BB_LOAD.exec(l)).find(Boolean);
	if (!mm || !ld) return null;
	const cl = L.find((l) => /^CPU:/.test(l)) ?? '';
	const pct = (k: string) => +(new RegExp(`(\\d+(?:\\.\\d+)?)% ${k}\\b`).exec(cl)?.[1] ?? 0);
	const hi = L.findIndex((l) => /^\s*PID\s+PPID\s+USER\s+STAT\s/.test(l));
	const cols = hi < 0 ? [] : L[hi].trim().split(/\s+/);
	const procs: TopProc[] = [];
	if (hi >= 0)
		for (const l of L.slice(hi + 1)) {
			// STAT 은 「S」 「R」 「S <」 처럼 두 칸일 수 있다: 숫자 칸(VSZ)이 나올 때까지가 STAT
			const p = l.trim().split(/\s+/);
			if (p.length < cols.length || !/^\d+$/.test(p[0])) continue;
			let i = 3;
			const st: string[] = [];
			while (i < p.length && !/^\d+[mgt]?$/.test(p[i])) st.push(p[i++]);
			// VSZ %VSZ CPU(번호) %CPU COMMAND
			const [, , , cpuPct, ...cmd] = p.slice(i);
			if (!cpuPct?.endsWith('%')) continue;
			procs.push({ pid: +p[0], ppid: +p[1], user: p[2], state: st.join(' '), cpu: parseFloat(cpuPct), mem: null, res: null, command: cmd.join(' ') });
		}
	const K = 1024;
	const count = (s: string) => procs.filter((x) => x.state.startsWith(s)).length;
	return {
		flavor: 'busybox',
		screens,
		load: [+ld[1], +ld[2], +ld[3]],
		tasks: { total: procs.length, running: count('R'), sleeping: count('S') + count('D') + count('I'), stopped: count('T'), zombie: count('Z') },
		cpu: { us: pct('usr'), sy: pct('sys'), ni: pct('nic'), id: pct('idle'), wa: pct('io'), st: null },
		mem: { total: (+mm[1] + +mm[2]) * K, free: +mm[2] * K, used: +mm[1] * K, cache: (+mm[4] + +mm[5]) * K, avail: null },
		swap: null,
		procs
	};
}

const r1 = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });

/** cpus: CPU 수 (nproc). 모르면 load 비교를 하지 않는다 */
export function topHints(t: Top, cpus?: number): Hint[] {
	const out: Hint[] = [];
	if (cpus) {
		const [l1, , l15] = t.load;
		if (l1 > cpus) out.push({ level: l1 > 2 * cpus ? 'error' : 'warning', title: `load average ${r1(l1)} (CPU ${cpus}개보다 큼)`, body: `1분 ${r1(l1)} · 15분 ${r1(l15)}. load 는 CPU 를 쓰거나 기다리는 프로세스와 디스크를 기다리는(D) 프로세스의 평균 수입니다. %Cpu 의 wa 가 크면 디스크, 아니면 CPU 가 모자랍니다.` });
	}
	if (t.tasks.zombie > 0) {
		const z = t.procs.filter((p) => p.state.startsWith('Z'));
		const parents = [...new Set(z.map((p) => p.ppid).filter((x) => x !== undefined))];
		out.push({ level: 'warning', title: `좀비 프로세스 ${t.tasks.zombie}개`, body: `끝났는데 부모가 거두지 않은 프로세스입니다${parents.length ? ` (부모 PID ${parents.join(', ')})` : ''}. 메모리는 쓰지 않지만 PID 를 차지합니다. 부모 프로세스를 고치거나 다시 띄우세요. 컨테이너라면 docker run --init (tini) 이 거둡니다.` });
	}
	if (t.cpu.wa >= 20) out.push({ level: t.cpu.wa >= 40 ? 'error' : 'warning', title: `I/O 대기 ${r1(t.cpu.wa)}%`, body: 'CPU 가 디스크를 기다리며 노는 비율입니다. iostat -x 로 어느 장치가 느린지 보세요.' });
	if (t.cpu.st !== null && t.cpu.st >= 10) out.push({ level: 'warning', title: `steal ${r1(t.cpu.st)}%`, body: '가상 머신에서 호스트가 이 VM 에 CPU 를 못 준 비율입니다. 인스턴스 크기·버스트 크레딧을 보세요.' });
	if (t.mem && t.mem.avail !== null && t.mem.avail / t.mem.total < 0.1) out.push({ level: t.mem.avail / t.mem.total < 0.05 ? 'error' : 'warning', title: `쓸 수 있는 메모리 ${Math.round((t.mem.avail / t.mem.total) * 100)}%`, body: 'avail Mem 이 전체의 10% 아래입니다. RES 가 큰 프로세스를 보세요. 곧 OOM killer 가 움직일 수 있습니다.' });
	const busy = [...t.procs].sort((a, b) => b.cpu - a.cpu)[0];
	if (busy && busy.cpu > 0)
		out.push({
			level: 'info',
			title: `가장 바쁜 프로세스: ${busy.command.split(' ')[0]} (PID ${busy.pid}) ${r1(busy.cpu)}%`,
			body: t.flavor === 'procps' ? 'procps top 의 %CPU 는 코어 하나가 100% 입니다 (여러 스레드면 100% 를 넘음). Java 라면 top -H -p <PID> 로 바쁜 스레드를 찾고, 그 번호를 16진수로 바꿔 jstack 의 nid 와 맞춰 보세요.' : 'busybox top 의 %CPU 는 전체 CPU 가 100% 입니다 (코어 하나를 다 써도 코어 수로 나눈 값).'
		});
	if (t.flavor === 'procps' && t.screens === 1) out.push({ level: 'info', title: '화면이 하나뿐입니다', body: '첫 화면의 %Cpu(s) 는 아주 짧은 순간이라 정확하지 않습니다. top -b -n 2 -d 1 의 둘째 화면이 지금 상태입니다.' });
	return out;
}
