import { it } from 'vitest';
// 진단 탭 열둘의 파서·알림과 홈 감지는 덜 붙인 입력에도 죽지 않는다: 예시(정답 자료)를 아무 데서나 자르고, 줄을 빼고, 섞고, 다른 탭 자료를 넣어도
// 예외 없이 null 이나 결과를 낸다 (탭에서 예외가 나면 화면 전체가 멈춘다)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detect } from '../../src/lib/detect.ts';
import { memHints, isMeminfo, parseMeminfo, parseFree } from '../../src/lib/linuxmem.ts';
import { parseDf, dfHints } from '../../src/lib/linuxdisk.ts';
import { parseLimits, limitHints } from '../../src/lib/ulimit.ts';
import { parseVmstat, vmstatHints } from '../../src/lib/vmstat.ts';
import { parseTop, topHints } from '../../src/lib/top.ts';
import { parseIostat, iostatHints } from '../../src/lib/iostat.ts';
import { parseSockets, socketHints, parseSsSummary, summaryHints } from '../../src/lib/sockets.ts';
import { parseOomKill, oomHints } from '../../src/lib/oomkill.ts';
import { parseSystemctl, systemctlHints } from '../../src/lib/systemctl.ts';
import { parseLsof, lsofHints, summarize } from '../../src/lib/lsof.ts';
import { parseDockerPs, psHints } from '../../src/lib/dockerps.ts';
import { parseNginxError, nginxHints } from '../../src/lib/nginxerr.ts';

const run = (parse, hints) => (t) => {
	const r = parse(t);
	if (r) hints(r);
	return r;
};
const TABS = {
	mem: run((t) => (isMeminfo(t) ? parseMeminfo(t) : parseFree(t)), memHints),
	disk: run(parseDf, dfHints),
	limits: run(parseLimits, limitHints),
	vmstat: run(parseVmstat, vmstatHints),
	top: run(parseTop, topHints),
	iostat: run(parseIostat, iostatHints),
	sockets: (t) => (run(parseSockets, socketHints)(t), run(parseSsSummary, summaryHints)(t)),
	oom: run(parseOomKill, oomHints),
	svc: run(parseSystemctl, systemctlHints),
	lsof: run(parseLsof, (l) => (lsofHints(l), summarize(l))),
	ps: run(parseDockerPs, psHints),
	errlog: run(parseNginxError, nginxHints)
};
const src = fs.readFileSync(new URL('../../src/lib/diag-samples.ts', import.meta.url), 'utf8');
const SAMPLES = Object.fromEntries([...src.matchAll(/^\t(\w+): \(\) => import\('\.\.\/\.\.\/(tests\/fixtures\/[^?']+)\?raw'\)/gm)].map((m) => [m[1], fs.readFileSync(new URL(`../../${m[2]}`, import.meta.url), 'utf8')]));

// 재현되게 고정 씨앗
let seed = 12345;
const rnd = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
function variants(t) {
	const lines = t.split('\n');
	const out = ['', ' ', '\n\n', t.slice(0, 1), t.trim()];
	for (let i = 0; i < 25; i++) out.push(t.slice(0, rnd(t.length + 1)));
	for (let i = 0; i < 10; i++) out.push(t.slice(rnd(t.length)));
	for (let i = 0; i < 10; i++) out.push(lines.filter(() => rnd(4) !== 0).join('\n'));
	for (let i = 0; i < 5; i++) out.push([...lines].sort(() => rnd(3) - 1).join('\n'));
	for (let i = 0; i < 5; i++) out.push(lines.map((l) => (rnd(5) === 0 ? l.slice(0, rnd(l.length + 1)) : l)).join('\n'));
	out.push(t.replace(/\n/g, '\r\n'), t.replace(/ +/g, '\t'), t.replace(/\d/g, '9'), t.replace(/\d+/g, ''), t.toUpperCase());
	return out;
}

it('예시를 자르고·빼고·섞어도 열두 탭의 파서·알림이 예외를 내지 않는다', () => {
	for (const [key, text] of Object.entries(SAMPLES))
		for (const [i, v] of variants(text).entries())
			assert.doesNotThrow(() => TABS[key](v), `${key} #${i}: ${JSON.stringify(v.slice(0, 80))}`);
});

// 탭마다 정답 자료 폴더의 모든 출력 파일 (배포판·버전·옵션별): 예시 하나보다 꼴이 다양하다
const DIRS = { mem: 'linuxmem', disk: 'df', limits: 'ulimit', vmstat: 'vmstat', top: 'top', iostat: 'iostat', sockets: 'sockets', oom: 'oomkill', svc: 'systemctl', lsof: 'lsof', ps: 'dockerps', errlog: 'nginxerr' };
const FILES = Object.entries(DIRS).flatMap(([k, d]) => {
	const dir = new URL(`../fixtures/${d}/`, import.meta.url);
	return fs.readdirSync(dir).filter((f) => !/\.(sh|py|java|conf|c|mjs)$/.test(f)).map((f) => [k, `${d}/${f}`, fs.readFileSync(new URL(f, dir), 'utf8')]);
});

it('정답 자료 파일 수백 개를 모두 자르고·빼고·섞어도 그 탭의 파서·알림이 예외를 내지 않는다', () => {
	assert.ok(FILES.length >= 400, String(FILES.length));
	for (const [key, file, text] of FILES)
		for (const [i, v] of variants(text).entries()) assert.doesNotThrow(() => TABS[key](v), `${file} #${i}: ${JSON.stringify(v.slice(0, 80))}`);
});

it('다른 탭의 예시를 넣어도 (그리고 이상한 글자도) 예외 없이 끝난다', () => {
	const odd = ['\u0000\u0001\u0002', '�'.repeat(50), '{"a":', '[[[[', 'x'.repeat(100000), '가나다 라마바\n'.repeat(100), '-'.repeat(500), '\t\t\t\n\t\t'];
	for (const key of Object.keys(TABS))
		for (const t of [...Object.values(SAMPLES), ...odd]) assert.doesNotThrow(() => TABS[key](t), `${key} ← ${JSON.stringify(t.slice(0, 60))}`);
});

it('홈 감지도 잘린 예시에 예외가 없고, 앞쪽 절반만 붙여도 대부분 같은 탭을 짚는다', () => {
	let same = 0;
	const SLUG = { ps: 'docker', errlog: 'nginx' };
	for (const [key, text] of Object.entries(SAMPLES)) {
		for (const v of variants(text)) assert.doesNotThrow(() => detect(v), key);
		const half = text.split('\n').slice(0, Math.max(3, Math.ceil(text.split('\n').length / 2))).join('\n');
		const top = detect(half)[0];
		if (top && top.slug === (SLUG[key] ?? 'server-tools') && top.target === key) same++;
	}
	assert.ok(same >= 10, `${same}/12`);
});
