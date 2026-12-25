import { it } from 'vitest';
// 진단 탭의 「예시」(diag-samples.ts): 정답 자료 파일을 그대로 읽는다. 예시마다 홈 감지가 그 탭으로 보내고, 그 탭이 알림을 하나 이상 낸다
// (예시를 눌러도 아무 말이 없으면 예시가 아니다)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detect } from '../../src/lib/detect.ts';
import { memHints, isMeminfo, parseMeminfo, parseFree } from '../../src/lib/linuxmem.ts';
import { parseDf, dfHints } from '../../src/lib/linuxdisk.ts';
import { parseLimits, limitHints } from '../../src/lib/ulimit.ts';
import { parseVmstat, vmstatHints } from '../../src/lib/vmstat.ts';
import { parseTop, topHints } from '../../src/lib/top.ts';
import { parseIostat, iostatHints } from '../../src/lib/iostat.ts';
import { parseSockets, socketHints } from '../../src/lib/sockets.ts';
import { parseTcpStat, tcpStatHints } from '../../src/lib/tcpstat.ts';
import { parseSysctl, sysctlHints } from '../../src/lib/sysctl.ts';
import { parseOomKill, oomHints } from '../../src/lib/oomkill.ts';
import { parseSystemctl, systemctlHints } from '../../src/lib/systemctl.ts';
import { parseLsof, lsofHints } from '../../src/lib/lsof.ts';
import { parseDockerPs, psHints } from '../../src/lib/dockerps.ts';
import { parseNginxError, nginxHints } from '../../src/lib/nginxerr.ts';

const src = fs.readFileSync(new URL('../../src/lib/diag-samples.ts', import.meta.url), 'utf8');
const samples = Object.fromEntries([...src.matchAll(/^\t(\w+): \(\) => import\('\.\.\/\.\.\/(tests\/fixtures\/[^?']+)\?raw'\)/gm)].map((m) => [m[1], m[2]]));
const read = (key) => fs.readFileSync(new URL(`../../${samples[key]}`, import.meta.url), 'utf8');
const SLUG = { ps: 'docker', errlog: 'nginx' };
const HINTS = {
	mem: (t) => memHints(isMeminfo(t) ? parseMeminfo(t) : parseFree(t)),
	disk: (t) => dfHints(parseDf(t)),
	limits: (t) => limitHints(parseLimits(t)),
	vmstat: (t) => vmstatHints(parseVmstat(t)),
	top: (t) => topHints(parseTop(t)),
	iostat: (t) => iostatHints(parseIostat(t)),
	sockets: (t) => socketHints(parseSockets(t)),
	tcpstat: (t) => tcpStatHints(parseTcpStat(t)),
	sysctl: (t) => sysctlHints(parseSysctl(t)),
	oom: (t) => oomHints(parseOomKill(t)),
	svc: (t) => systemctlHints(parseSystemctl(t)),
	lsof: (t) => lsofHints(parseLsof(t)),
	ps: (t) => psHints(parseDockerPs(t)),
	errlog: (t) => nginxHints(parseNginxError(t))
};

it('예시 열네 개: 파일이 있고, 홈 감지가 그 탭으로 보낸다', () => {
	assert.deepEqual(Object.keys(samples).sort(), Object.keys(HINTS).sort());
	for (const [key, file] of Object.entries(samples)) {
		assert.ok(fs.existsSync(new URL(`../../${file}`, import.meta.url)), file);
		const top = detect(read(key))[0];
		assert.deepEqual([top.slug, top.target], [SLUG[key] ?? 'server-tools', key], `${key}: ${file}`);
	}
});

it('예시마다 그 탭이 알림을 하나 이상 낸다', () => {
	for (const key of Object.keys(samples)) assert.ok(HINTS[key](read(key)).length >= 1, key);
});

it('예시 단추는 진단 탭마다 있고, sample 이름은 diag-samples.ts 의 열쇠', () => {
	const files = ['server-tools/MemTab', 'server-tools/DiskTab', 'server-tools/LimitsTab', 'server-tools/VmstatTab', 'server-tools/TopTab', 'server-tools/IostatTab', 'server-tools/SocketsTab', 'server-tools/TcpStatTab', 'server-tools/SysctlTab', 'server-tools/OomTab', 'server-tools/SvcTab', 'server-tools/LsofTab', 'docker/PsTab', 'nginx/ErrorLog'];
	const used = files.map((f) => /<SampleButtons bind:text sample="(\w+)"[^\n]*? for="([\w-]+)"/.exec(fs.readFileSync(new URL(`../../src/routes/${f}.svelte`, import.meta.url), 'utf8')));
	assert.ok(used.every(Boolean), files.filter((_, i) => !used[i]).join());
	assert.deepEqual(used.map((m) => m[1]).sort(), Object.keys(samples).sort());
	// for 는 그 파일의 textarea id
	for (let i = 0; i < files.length; i++) assert.match(fs.readFileSync(new URL(`../../src/routes/${files[i]}.svelte`, import.meta.url), 'utf8'), new RegExp(`<textarea[\\s\\S]{0,40}id="${used[i][2]}"`), files[i]);
});
