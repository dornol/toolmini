/**
 * ulimit -a / -aH 와 /proc/<pid>/limits 읽기 (/server-tools 한도 탭). 정답: tests/fixtures/ulimit/make.sh 가
 * docker run --ulimit nofile=1024:4096 --ulimit nproc=512:1024 --ulimit core=0:0 으로 띄운 컨테이너에서 찍은 출력
 *  - bash 4.2·5.0·5.2 「open files (-n) 1024」, busybox ash 「open files (-n) 1024」, dash 「nofiles 1024」, zsh 「-n: file descriptors 1024」
 *  - /proc/<pid>/limits 「Max open files 1024 4096 files」 (소프트·하드가 같이)
 *  - 크기는 바이트로 바꿔 담는다: kbytes 는 1024, blocks 는 bash 만 1024·dash·busybox·zsh 는 512 (core 1MiB 가 bash 1024 · 나머지 2048 로 찍힘)
 *  - JVM(HotSpot)은 Linux 에서 시작할 때 열린 파일 소프트 한도를 하드까지 올린다 (-XX:+MaxFDLimit 기본값, JDK 17·21 의 /proc/<pid>/limits 로 확인)
 */
import type { Hint } from './gclog';

export type LimitKey = 'nofile' | 'nproc' | 'core' | 'stack' | 'memlock' | 'as' | 'rss' | 'cpu' | 'fsize' | 'data' | 'locks' | 'sigpending' | 'msgqueue' | 'nice' | 'rtprio' | 'rttime' | 'pipe';
/** null = unlimited. 크기 한도(core·fsize·data·stack·memlock·rss·as·msgqueue)는 바이트 */
export type Limits = { source: 'ulimit' | 'proc'; shell: 'bash' | 'busybox' | 'dash' | 'zsh' | null; soft: Partial<Record<LimitKey, number | null>>; hard: Partial<Record<LimitKey, number | null>> };

export const LABEL: Record<LimitKey, string> = {
	nofile: '열린 파일 (nofile)',
	nproc: '프로세스·스레드 (nproc)',
	core: '코어 덤프 크기',
	stack: '스택 크기',
	memlock: '잠금 메모리 (memlock)',
	as: '주소 공간 (가상 메모리)',
	rss: '상주 메모리 (rss)',
	cpu: 'CPU 시간',
	fsize: '파일 크기',
	data: '데이터 영역',
	locks: '파일 잠금',
	sigpending: '대기 시그널',
	msgqueue: 'POSIX 메시지 큐',
	nice: 'nice 우선순위',
	rtprio: '실시간 우선순위',
	rttime: '실시간 CPU 시간',
	pipe: '파이프 크기'
};

/** bash·busybox·zsh 의 옵션 글자 */
const LETTER: Record<string, LimitKey> = { c: 'core', d: 'data', e: 'nice', f: 'fsize', i: 'sigpending', l: 'memlock', m: 'rss', n: 'nofile', p: 'pipe', q: 'msgqueue', r: 'rtprio', s: 'stack', t: 'cpu', u: 'nproc', v: 'as', x: 'locks', R: 'rttime' };
/** dash 의 이름 */
const DASH: Record<string, LimitKey> = { 'time(seconds)': 'cpu', 'file(blocks)': 'fsize', 'data(kbytes)': 'data', 'stack(kbytes)': 'stack', 'coredump(blocks)': 'core', 'memory(kbytes)': 'rss', 'locked memory(kbytes)': 'memlock', process: 'nproc', nofiles: 'nofile', 'vmemory(kbytes)': 'as', locks: 'locks', rtprio: 'rtprio' };
/** /proc/<pid>/limits 의 이름 */
const PROC: Record<string, LimitKey> = { 'Max cpu time': 'cpu', 'Max file size': 'fsize', 'Max data size': 'data', 'Max stack size': 'stack', 'Max core file size': 'core', 'Max resident set': 'rss', 'Max processes': 'nproc', 'Max open files': 'nofile', 'Max locked memory': 'memlock', 'Max address space': 'as', 'Max file locks': 'locks', 'Max pending signals': 'sigpending', 'Max msgqueue size': 'msgqueue', 'Max nice priority': 'nice', 'Max realtime priority': 'rtprio', 'Max realtime timeout': 'rttime' };

const val = (v: string): number | null | undefined => (v === 'unlimited' ? null : /^\d+$/.test(v) ? +v : undefined);
const KB = new Set<LimitKey>(['data', 'stack', 'memlock', 'rss', 'as']);
const BLOCKS = new Set<LimitKey>(['core', 'fsize']);
/** ulimit 이 찍은 값을 바이트로 (크기 한도만) */
export function scale(k: LimitKey, n: number | null, shell: Limits['shell']): number | null {
	if (n === null) return null;
	if (KB.has(k)) return n * 1024;
	if (BLOCKS.has(k)) return n * (shell === 'bash' ? 1024 : 512);
	if (k === 'pipe') return n * 512;
	return n;
}

const BASH_LINE = /^\s*[a-zA-Z][\w ./-]*?(?:\s*\([^)]*\))?\s*\((?:[^)]*,\s*)?-([a-zA-Z])\)\s+(unlimited|\d+)\s*$/;
const ZSH_LINE = /^-([a-zA-Z])(?: \d+)?:\s+[\w ()./-]+?\s+(unlimited|\d+)\s*$/;
const PROC_LINE = /^(Max [a-z ]+?)\s{2,}(unlimited|\d+)\s+(unlimited|\d+)(?:\s+\w+)?\s*$/;

/** ulimit·/proc 의 줄은 100자 안쪽: 긴 줄은 정규식에 넣지 않는다 (BASH_LINE 의 [\w ./-]*? 와 PROC_LINE 의 [a-z ]+?\s{2,} 는 긴 줄에 되짚기가 n² 으로, 10만 자에 25초) */
const MAX_LINE = 200;
const short = (text: string, n?: number) => text.split(/\r?\n/, n).filter((l) => l.length <= MAX_LINE);

export function isLimits(text: string): boolean {
	const l = short(text, 80);
	if (l.some((x) => /^Limit\s+Soft Limit\s+Hard Limit/.test(x))) return true;
	const n = (re: RegExp) => l.filter((x) => re.test(x)).length;
	return n(BASH_LINE) >= 5 || n(ZSH_LINE) >= 5 || (n(/^(nofiles|process|coredump\(blocks\)|stack\(kbytes\)|time\(seconds\))\s+(unlimited|\d+)$/) >= 3);
}

/**
 * hard: 이 글이 -aH 였는지 (ulimit 은 글만으로는 소프트·하드를 알 수 없다). /proc 은 둘 다 있다
 */
export function parseLimits(text: string, hard = false): Limits | null {
	const lines = short(text);
	if (lines.some((x) => /^Limit\s+Soft Limit\s+Hard Limit/.test(x))) {
		const out: Limits = { source: 'proc', shell: null, soft: {}, hard: {} };
		for (const l of lines) {
			const m = PROC_LINE.exec(l);
			const k = m && PROC[m[1]];
			if (!k) continue;
			out.soft[k] = val(m[2]) as number | null;
			out.hard[k] = val(m[3]) as number | null;
		}
		return Object.keys(out.soft).length ? out : null;
	}
	const got: Partial<Record<LimitKey, number | null>> = {};
	let shell: Limits['shell'] = null;
	for (const l of lines) {
		let m: RegExpExecArray | null;
		let k: LimitKey | undefined;
		let v: string | undefined;
		if ((m = ZSH_LINE.exec(l))) {
			k = LETTER[m[1]];
			v = m[2];
			shell = 'zsh';
		} else if ((m = BASH_LINE.exec(l))) {
			k = LETTER[m[1]];
			v = m[2];
			// busybox 는 단위를 이름 뒤 괄호에 「(kb)」, bash 는 옵션 괄호 안에 「(kbytes, -d)」
			shell ??= /^\s*[\w ]+\((kb|blocks|bytes|seconds)\)\s+\(-/.test(l) ? 'busybox' : /\([^)]*, -[a-zA-Z]\)/.test(l) ? 'bash' : null;
		} else if ((m = /^(.+?)\s+(unlimited|\d+)$/.exec(l.trim())) && DASH[m[1]]) {
			k = DASH[m[1]];
			v = m[2];
			shell = 'dash';
		}
		if (k && v !== undefined) got[k] = val(v) as number | null;
	}
	if (Object.keys(got).length < 3) return null;
	for (const k of Object.keys(got) as LimitKey[]) got[k] = scale(k, got[k]!, shell);
	return { source: 'ulimit', shell, soft: hard ? {} : got, hard: hard ? got : {} };
}

/** 소프트만 있는 ulimit -a 에 -aH 를 합친다 */
export function mergeHard(soft: Limits, hard: Limits): Limits {
	return { ...soft, hard: { ...soft.hard, ...hard.hard } };
}

/** 바이트 → KiB·MiB·GiB */
export const fmtSize = (n: number | null | undefined) => {
	if (n === undefined) return '?';
	if (n === null) return 'unlimited';
	const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
	let i = 0;
	while (n >= 1024 && i < u.length - 1) (n /= 1024), i++;
	return `${n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })} ${u[i]}`;
};
export const SIZE_KEYS = new Set<LimitKey>([...KB, ...BLOCKS, 'msgqueue', 'pipe']);
const fmt = (n: number | null | undefined) => (n === undefined ? '?' : n === null ? 'unlimited' : n.toLocaleString('ko-KR'));

export function limitHints(l: Limits): Hint[] {
	const out: Hint[] = [];
	const has = (k: LimitKey) => k in l.soft || k in l.hard;
	const s = (k: LimitKey) => (k in l.soft ? l.soft[k] : l.hard[k]);
	const big = (n: number | null | undefined, min: number) => n === null || (n !== undefined && n >= min);
	if (has('nofile')) {
		const soft = l.soft.nofile,
			hard = l.hard.nofile;
		const eff = hard !== undefined ? hard : soft; // JVM 은 하드까지 올린다
		if (!big(eff, 65536))
			out.push({
				level: 'warning',
				title: `열린 파일 한도가 ${fmt(eff)} 입니다${hard !== undefined && soft !== undefined && soft !== hard ? ` (소프트 ${fmt(soft)} · 하드 ${fmt(hard)})` : ''}`,
				body: '소켓·파일·jar 가 많은 서버는 「Too many open files」 가 납니다. 65536 이상을 권합니다: systemd 는 LimitNOFILE=65536, Docker 는 --ulimit nofile=65536:65536, 로그인 셸은 /etc/security/limits.conf.'
			});
		if (soft !== undefined && hard !== undefined && soft !== null && soft !== hard)
			out.push({ level: 'info', title: `Java 는 열린 파일 소프트 한도(${fmt(soft)})를 하드(${fmt(hard)})까지 스스로 올립니다`, body: 'HotSpot 의 -XX:+MaxFDLimit (Linux 기본값) 입니다. 그러니 Java 서버에서는 하드 한도가 실제 한도입니다 (-XX:-MaxFDLimit 이면 소프트 그대로). jcmd 없이 확인: cat /proc/<pid>/limits' });
		else if (soft !== undefined && hard === undefined && !big(soft, 65536)) out.push({ level: 'info', title: '하드 한도도 보세요 (ulimit -aH)', body: 'Java 는 시작할 때 열린 파일 소프트 한도를 하드까지 올리므로, Java 서버에서 실제로 걸리는 것은 하드 한도입니다.' });
	}
	if (has('nproc') && !big(s('nproc'), 4096))
		out.push({ level: 'warning', title: `프로세스·스레드 한도가 ${fmt(s('nproc'))} 입니다`, body: '사용자 하나의 스레드까지 셉니다. 스레드가 많은 Java 서버는 「OutOfMemoryError: unable to create native thread」 가 납니다 (Java 가 스스로 올리지 않음). systemd 는 TasksMax·LimitNPROC 도 보세요.' });
	if (has('core') && s('core') === 0) out.push({ level: 'info', title: '코어 덤프가 꺼져 있습니다 (core 0)', body: 'JVM 이 죽어도 hs_err_pid*.log 는 남지만 코어 파일은 없습니다. 원인 분석에 코어가 필요하면 ulimit -c unlimited (systemd 는 LimitCORE=infinity).' });
	if (has('memlock') && l.soft.memlock !== undefined && l.soft.memlock !== null && l.soft.memlock < 64 * 1024 ** 2) out.push({ level: 'info', title: `잠금 메모리 한도 ${fmtSize(l.soft.memlock)}`, body: 'Elasticsearch 의 bootstrap.memory_lock 이나 JVM 의 -XX:+AlwaysPreTouch 와 큰 페이지를 쓸 때 모자랄 수 있습니다.' });
	return out;
}
