/**
 * lsof · ls -l /proc/<pid>/fd 읽기 (/server-tools 열린 파일 탭): 「Too many open files」 와 「df 는 꽉 찼는데 du 는 작다」(지웠는데 열려 있는 파일).
 * 정답: tests/fixtures/lsof/make.sh 가 fds.py 로 정한 수의 파일·소켓·파이프를 열어 둔 채 (debian 12·ubuntu 24.04·rocky 9·alpine 3.20, lsof 4.94~4.99)
 * lsof -p · -nP · -a +L1 · 모든 프로세스, ls -l /proc/<pid>/fd 를 찍고 /proc 의 readlink·stat 으로 센 답과 함께 받은 것
 *  - lsof 의 칸은 머리 위치로 가른다: COMMAND·USER 는 왼쪽, PID·DEVICE·SIZE/OFF·NODE 는 오른쪽 맞춤, NAME 은 머리의 NAME 자리부터 끝까지 (빈칸이 있어도)
 *  - FD 가 cwd·rtd·txt·mem·DEL·mmap 이면 fd 가 아니다 (ulimit -n 에 안 셈)
 *  - 지운 파일: NAME 끝의 「 (deleted)」, +L1 이면 NLINK 0
 */
import type { Hint } from './gclog';
import { pushTo } from './utils.js';

export type Fd = { cmd: string; pid: number; user: string | null; fd: string; type: string; size: number | null; name: string; deleted: boolean };
export type Lsof = { from: 'lsof' | 'proc'; fds: Fd[] };

const NOT_FD = new Set(['cwd', 'rtd', 'txt', 'mem', 'DEL', 'mmap', 'ltx', 'pd', 'jld', 'tr', 'err']);
export const isRealFd = (f: Fd) => /^\d+/.test(f.fd) || !NOT_FD.has(f.fd);

export function isLsof(text: string): boolean {
	const t = text.slice(0, 20000);
	return /^COMMAND\s+PID\s+(?:TID\s+(?:TASKCMD\s+)?)?USER\s+FD\s+TYPE\s+DEVICE\s+SIZE\/OFF\s+(?:NLINK\s+)?NODE\s+NAME\s*$/m.test(t) || (/^total \d+$/m.test(t) && (t.match(/^l[-rwx]{9}\S*\s+\d+\s+\S+\s+\S+\s+\d+\s+.+? \d+ -> /gm)?.length ?? 0) >= 3);
}

function fromLsof(text: string): Fd[] {
	const out: Fd[] = [];
	let cols: { name: string; at: number; end: number }[] = [];
	let nameAt = -1;
	for (const raw of text.split(/\r?\n/)) {
		if (/^COMMAND\s+PID\s/.test(raw)) {
			cols = [...raw.matchAll(/\S+/g)].map((m) => ({ name: m[0], at: m.index!, end: m.index! + m[0].length }));
			// 머리 줄이 잘려 NAME 칸이 없으면 이 표는 읽지 않는다
			nameAt = cols.find((c) => c.name === 'NAME')?.at ?? -1;
			continue;
		}
		if (nameAt < 0 || !raw.trim()) continue;
		const head = raw.slice(0, nameAt);
		const name = raw.slice(nameAt).trim();
		// 머리 칸과 겹치는(없으면 가장 가까운) 칸에 낱말을 놓는다
		const cell: Record<string, string> = {};
		for (const m of head.matchAll(/\S+/g)) {
			const a = m.index!;
			const b = a + m[0].length;
			let best = cols[0];
			let score = -Infinity;
			for (const c of cols) {
				if (c.name === 'NAME') continue;
				const s = Math.min(b, c.end) - Math.max(a, c.at);
				if (s > score) [best, score] = [c, s];
			}
			cell[best.name] = cell[best.name] ? `${cell[best.name]} ${m[0]}` : m[0];
		}
		if (!cell.PID || !/^\d+$/.test(cell.PID)) continue;
		const size = cell['SIZE/OFF'];
		out.push({
			cmd: cell.COMMAND ?? '',
			pid: +cell.PID,
			user: cell.USER ?? null,
			fd: cell.FD ?? '',
			type: cell.TYPE ?? '',
			size: size && /^\d+$/.test(size) ? +size : null,
			name: name.replace(/ \(deleted\)$/, ''),
			deleted: / \(deleted\)$/.test(name) || cell.NLINK === '0'
		});
	}
	return out;
}

function fromProc(text: string): Fd[] {
	const out: Fd[] = [];
	for (const l of text.split(/\r?\n/)) {
		const m = /^l([-rwx]{9})\S*\s+\d+\s+(\S+)\s+\S+\s+\d+\s+.+? (\d+) -> (.*)$/.exec(l);
		if (!m) continue;
		const target = m[4];
		const deleted = / \(deleted\)$/.test(target);
		const name = target.replace(/ \(deleted\)$/, '');
		const type = /^socket:/.test(name) ? 'sock' : /^pipe:/.test(name) ? 'FIFO' : /^anon_inode:/.test(name) ? 'a_inode' : /^\/dev\//.test(name) ? 'CHR' : 'REG';
		const mode = m[1].startsWith('r') && m[1][1] === 'w' ? 'u' : m[1].startsWith('r') ? 'r' : 'w';
		out.push({ cmd: '', pid: 0, user: m[2], fd: `${m[3]}${mode}`, type, size: null, name, deleted });
	}
	return out;
}

export function parseLsof(text: string): Lsof {
	return /^COMMAND\s+PID\s/m.test(text) ? { from: 'lsof', fds: fromLsof(text) } : { from: 'proc', fds: fromProc(text) };
}

export type ProcSum = { pid: number; cmd: string; fds: number; byType: Record<string, number>; same: [string, number][]; deleted: Fd[] };

/** 프로세스마다: 진짜 fd 수, 종류별, 같은 파일을 여러 번, 지웠는데 열린 것 (같은 inode 는 하나로) */
export function summarize(l: Lsof): ProcSum[] {
	const by = new Map<number, Fd[]>();
	for (const f of l.fds) pushTo(by, f.pid, f);
	return [...by].map(([pid, fs]) => {
		const real = fs.filter(isRealFd);
		const byType: Record<string, number> = {};
		const kind = (f: Fd) => (/^IPv[46]$|^sock$|^unix$/.test(f.type) ? 'socket' : f.type === 'FIFO' ? 'pipe' : f.type === 'REG' ? 'file' : f.type === 'DIR' ? 'dir' : f.type || '?');
		for (const f of real) byType[kind(f)] = (byType[kind(f)] ?? 0) + 1;
		const files = new Map<string, number>();
		for (const f of real) if (f.type === 'REG') files.set(f.name, (files.get(f.name) ?? 0) + 1);
		const seen = new Set<string>();
		// 같은 지운 파일을 fd 여럿으로 열면 디스크는 한 번만 붙잡는다
		const deleted = fs.filter((f) => f.deleted && f.type === 'REG' && !seen.has(f.name) && seen.add(f.name));
		return { pid, cmd: fs[0].cmd, fds: real.length, byType, same: [...files].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]), deleted };
	}).sort((a, b) => b.fds - a.fds);
}

const size = (b: number) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GiB` : b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(1)} MiB` : `${Math.round(b / 1024)} KiB`);

export function lsofHints(l: Lsof): Hint[] {
	const out: Hint[] = [];
	const ps = summarize(l);
	const who = (p: ProcSum) => (p.pid ? `${p.cmd} (PID ${p.pid})` : '/proc/<pid>/fd 의 프로세스');
	const allDel = ps.flatMap((p) => p.deleted.map((f) => ({ p, f })));
	const delSum = allDel.reduce((n, x) => n + (x.f.size ?? 0), 0);
	if (allDel.length)
		out.push({
			level: delSum >= 2 ** 30 ? 'error' : 'warning',
			title: `지웠는데 아직 열려 있는 파일 ${allDel.length}개${delSum ? ` (${size(delSum)})` : ''}: 디스크가 안 돌아옵니다`,
			body: `${allDel.slice(0, 5).map((x) => `${x.f.name}${x.f.size != null ? ` ${size(x.f.size)}` : ''} ← ${who(x.p)} fd ${x.f.fd.replace(/\D+$/, '')}`).join(', ')}. df 는 꽉 찼는데 du 로는 안 보이는 까닭입니다. 프로세스를 다시 시작하면 돌아오고, 당장은 : > /proc/<pid>/fd/<fd> 로 크기를 0 으로 비울 수 있습니다. 로그를 지우지 말고 logrotate 의 copytruncate 나 앱의 로그 롤링을 쓰세요.`
		});
	for (const p of ps) {
		const top = p.same[0];
		if (top && top[1] >= 10) out.push({ level: 'error', title: `${who(p)}: 같은 파일을 ${top[1]}번 열어 두었습니다 (${top[0]})`, body: '연 뒤 닫지 않는 누수입니다 (try-with-resources·close 빠짐, 요청마다 새 FileWriter·Logger). 쌓이면 「Too many open files」 로 소켓도 못 엽니다.' });
		if (p.fds >= 1000) out.push({ level: p.fds >= 4000 ? 'error' : 'warning', title: `${who(p)}: 열린 fd ${p.fds.toLocaleString('ko-KR')}개`, body: `한도(ulimit -n, 흔히 1024·4096·65536)는 cat /proc/${p.pid || '<pid>'}/limits 의 Max open files 로 보세요 (한도 탭에 붙여 넣으면 풀어 봅니다). 소켓 ${p.byType.socket ?? 0}·파일 ${p.byType.file ?? 0}·파이프 ${p.byType.pipe ?? 0}.` });
		if ((p.byType.socket ?? 0) >= 500) out.push({ level: 'info', title: `${who(p)}: 소켓 ${p.byType.socket}개`, body: 'ss -tanp 출력을 소켓 탭에 붙여 넣으면 CLOSE_WAIT·TIME_WAIT 로 나눠 봅니다.' });
	}
	return out;
}
