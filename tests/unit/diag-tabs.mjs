// 진단 탭(예시 단추가 있는 탭) 표 하나: diag-samples · diag-robust 시험이 같이 쓴다. 탭을 더하면 여기에 한 줄 (diag-samples.ts 의 열쇠와 같은지 시험이 본다)
//  hints: 탭이 그리는 것 전부 (알림·표·고치기 설정), 입력이 그 꼴이 아니면 null
//  dir  : 정답 자료 폴더 (tests/fixtures/<dir>), slug: 홈 감지가 보내는 페이지 (기본 server-tools)
import fs from 'node:fs';
import { memHints, isMeminfo, parseMeminfo, parseFree } from '../../src/lib/linuxmem.ts';
import { parseDf, dfHints } from '../../src/lib/linuxdisk.ts';
import { parseLimits, limitHints } from '../../src/lib/ulimit.ts';
import { parseVmstat, vmstatHints } from '../../src/lib/vmstat.ts';
import { parseTop, topHints } from '../../src/lib/top.ts';
import { parseIostat, iostatHints } from '../../src/lib/iostat.ts';
import { parseSockets, socketHints, parseSsSummary, summaryHints } from '../../src/lib/sockets.ts';
import { parseTcpStat, tcpStatHints, keyRows, diffTcpStat } from '../../src/lib/tcpstat.ts';
import { parseSysctl, sysctlHints, keyRows as sysctlRows, fixConf } from '../../src/lib/sysctl.ts';
import { parseProcStatus, procStatusHints, statusRows } from '../../src/lib/procstatus.ts';
import { parseCgroup, cgroupHints, summaryRows } from '../../src/lib/cgroup.ts';
import { parseOomKill, oomHints } from '../../src/lib/oomkill.ts';
import { parseSystemctl, systemctlHints } from '../../src/lib/systemctl.ts';
import { parseLsof, lsofHints, summarize } from '../../src/lib/lsof.ts';
import { parseDockerPs, psHints } from '../../src/lib/dockerps.ts';
import { parseNginxError, nginxHints } from '../../src/lib/nginxerr.ts';

/** 읽고, 되면 그리는 것을 다 부른 뒤 알림을 돌려준다 */
const run =
	(parse, hints, ...more) =>
	(t) => {
		const r = parse(t);
		if (!r) return null;
		for (const f of more) f(r);
		return hints(r);
	};

export const TABS = {
	mem: { dir: 'linuxmem', hints: run((t) => (isMeminfo(t) ? parseMeminfo(t) : parseFree(t)), memHints) },
	disk: { dir: 'df', hints: run(parseDf, dfHints) },
	limits: { dir: 'ulimit', hints: run(parseLimits, limitHints) },
	vmstat: { dir: 'vmstat', hints: run(parseVmstat, vmstatHints) },
	top: { dir: 'top', hints: run(parseTop, topHints) },
	iostat: { dir: 'iostat', hints: run(parseIostat, iostatHints) },
	// 소켓 탭은 ss -s 요약도 받는다 (둘 다 불러 본다)
	sockets: {
		dir: 'sockets',
		hints: (t) => {
			const a = run(parseSockets, socketHints)(t);
			const b = run(parseSsSummary, summaryHints)(t);
			return a ?? b;
		}
	},
	tcpstat: { dir: 'netstat', hints: run(parseTcpStat, tcpStatHints, keyRows, (s) => tcpStatHints(diffTcpStat(s, s), true)) },
	sysctl: { dir: 'sysctl', hints: run(parseSysctl, sysctlHints, sysctlRows, fixConf) },
	procstatus: { dir: 'procstatus', hints: run(parseProcStatus, procStatusHints, statusRows) },
	cgroup: { dir: 'cgroup', hints: run(parseCgroup, cgroupHints, summaryRows) },
	oom: { dir: 'oomkill', hints: run(parseOomKill, oomHints) },
	svc: { dir: 'systemctl', hints: run(parseSystemctl, systemctlHints) },
	lsof: { dir: 'lsof', hints: run(parseLsof, lsofHints, summarize) },
	ps: { dir: 'dockerps', slug: 'docker', hints: run(parseDockerPs, psHints) },
	errlog: { dir: 'nginxerr', slug: 'nginx', hints: run(parseNginxError, nginxHints) }
};

/** diag-samples.ts 의 열쇠 → 예시 파일 (tests/fixtures/...) */
const src = fs.readFileSync(new URL('../../src/lib/diag-samples.ts', import.meta.url), 'utf8');
export const SAMPLE_FILES = Object.fromEntries([...src.matchAll(/^\t(\w+): \(\) => import\('\.\.\/\.\.\/(tests\/fixtures\/[^?']+)\?raw'\)/gm)].map((m) => [m[1], m[2]]));
export const readSample = (key) => fs.readFileSync(new URL(`../../${SAMPLE_FILES[key]}`, import.meta.url), 'utf8');

/** 예시 단추(<SampleButtons>)를 쓰는 화면 파일 (src/routes 아래, 확장자 뺀 경로) */
export function sampleButtonFiles() {
	const root = new URL('../../src/routes/', import.meta.url);
	return fs
		.readdirSync(root, { recursive: true })
		.filter((f) => f.endsWith('.svelte') && fs.readFileSync(new URL(f, root), 'utf8').includes('<SampleButtons'))
		.map((f) => f.replace(/\.svelte$/, ''))
		.sort();
}
