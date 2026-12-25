import { it } from 'vitest';
// /server-tools 의 top -b 읽기 (top.ts). 정답: tests/fixtures/top/make.sh 가 procps-ng 배포판 5가지와 busybox 에서
// yes 2개·좀비 1개·sleep 을 띄우고 찍은 top -b -n 1 · -n 2 -d 1 과, 같은 순간의 ps -eo pid,stat,comm · nproc
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isTop, parseTop, topHints, resBytes } from '../../src/lib/top.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/top/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const outs = fs.readdirSync(D).filter((f) => f.endsWith('.txt') && !f.endsWith('.ps.txt'));
const base = (f) => f.replace(/(\.2)?\.txt$/, '');
const ps = (f) => {
	const t = read(`${base(f)}.ps.txt`);
	return { rows: t.split('\n').filter((l) => /^\s*\d+ /.test(l)).map((l) => l.trim().split(/\s+/)), nproc: +/^nproc (\d+)/m.exec(t)[1] };
};

it('fixture: 6가지 × 화면 하나·둘 = 12개', () => {
	assert.equal(outs.length, 12);
	assert.equal(outs.filter((f) => f.startsWith('busybox')).length, 2);
});

it('같은 순간의 ps 와: 작업 수·좀비 수·PID (top 자신과 ps 자신은 하나씩 서로 바뀜), 화면 수, 마지막 화면', () => {
	for (const f of outs) {
		const t = parseTop(read(f));
		const p = ps(f);
		assert.equal(t.flavor, f.startsWith('busybox') ? 'busybox' : 'procps', f);
		assert.equal(t.screens, f.includes('.2.') ? 2 : 1, f);
		assert.equal(t.tasks.total, p.rows.length, f);
		assert.equal(t.tasks.zombie, p.rows.filter((r) => r[1].startsWith('Z')).length, f);
		assert.equal(t.tasks.zombie, 1, f);
		assert.equal(t.tasks.running, p.rows.filter((r) => r[1].startsWith('R')).length, f);
		const mine = new Set(t.procs.filter((x) => !/^top\b/.test(x.command)).map((x) => x.pid));
		const theirs = new Set(p.rows.filter((r) => r[2] !== 'ps').map((r) => +r[0]));
		assert.deepEqual(mine, theirs, f);
		assert.equal(t.procs.length, t.tasks.total, f);
		// 여러 화면이면 마지막 화면만 (프로세스가 두 번 세지지 않음)
		assert.equal(new Set(t.procs.map((x) => x.pid)).size, t.procs.length, f);
	}
});

it('%CPU 기준: procps 는 코어 하나가 100% (yes 가 90 넘음), busybox 는 전체가 100% (yes ≈ 100/nproc)', () => {
	for (const f of outs) {
		const t = parseTop(read(f));
		const yes = t.procs.filter((x) => x.command.split(' ')[0] === 'yes');
		assert.equal(yes.length, 2, f);
		const want = f.startsWith('busybox') ? 100 / ps(f).nproc : 100;
		for (const y of yes) assert.ok(Math.abs(y.cpu - want) <= (f.startsWith('busybox') ? 3 : 10), `${f}: ${y.cpu} vs ${want}`);
		assert.ok(t.load.every((x) => x >= 0) && t.load.length === 3, f);
		// 메모리: 전체 = used + free (busybox), procps 는 MiB·KiB 를 바이트로 (같은 호스트라 전체가 같은 GiB)
		assert.ok(Math.abs(t.mem.total / 1024 ** 3 - 7.75) < 0.2, `${f}: ${t.mem.total}`);
		assert.equal(t.mem.avail === null, f.startsWith('busybox'), f);
		if (t.flavor === 'procps') assert.ok(t.procs.every((x) => x.res !== null && x.mem !== null), f);
		else assert.ok(t.procs.every((x) => x.ppid >= 0), f);
	}
	// busybox STAT 은 두 칸일 수 있다 (우선순위 높음 「S <」): 숫자 칸까지가 STAT
	const hi = parseTop(read('busybox.txt').replace(/^(\s+10\s+1 root\s+)S(\s+)1716/m, '$1S <$21716'));
	assert.deepEqual(['state', 'cpu', 'command'].map((k) => hi.procs.find((x) => x.pid === 10)[k]), ['S <', 0, 'sleep 300']);
	// busybox 는 좀비의 부모 PID 까지
	const bb = parseTop(read('busybox.txt'));
	const z = bb.procs.find((x) => x.state === 'Z');
	assert.equal(bb.procs.find((x) => x.pid === z.ppid).command, 'sleep 60');
});

it('알림: 좀비 (busybox 는 부모 PID 까지), 가장 바쁜 프로세스, 화면 하나뿐 (procps 만), CPU 수를 주면 load 비교', () => {
	for (const f of outs) {
		const t = parseTop(read(f));
		const h = topHints(t, ps(f).nproc);
		const titles = h.map((x) => x.title);
		assert.equal(titles[0], '좀비 프로세스 1개', f);
		assert.equal(/부모 PID \d+/.test(h[0].body), t.flavor === 'busybox', f);
		assert.match(titles[1], /^가장 바쁜 프로세스: yes \(PID \d+\) [\d.]+%$/, f);
		assert.equal(titles.includes('화면이 하나뿐입니다'), t.flavor === 'procps' && t.screens === 1, f);
		assert.ok(!titles.some((x) => /^load average/.test(x)), `${f}: CPU 12개에 load 가 작다`);
	}
	const t = parseTop(read('debian-12.2.txt'));
	const at = (load, cpus) => topHints({ ...t, load: [load, 0, 0] }, cpus).find((x) => /^load average/.test(x.title))?.level ?? null;
	assert.deepEqual([at(4, 4), at(4.1, 4), at(8, 4), at(8.1, 4), at(100, undefined)], [null, 'warning', 'warning', 'error', null]);
	const with_ = (cpu, mem) => topHints({ ...t, cpu: { ...t.cpu, ...cpu }, mem: { ...t.mem, ...mem } }).map((x) => `${x.level}:${x.title.split(' ')[0]}`);
	assert.deepEqual(with_({ wa: 19.9 }, {}).filter((x) => x.includes('I/O')), []);
	assert.deepEqual(with_({ wa: 20 }, {}).filter((x) => x.includes('I/O')), ['warning:I/O']);
	assert.deepEqual(with_({ wa: 40 }, {}).filter((x) => x.includes('I/O')), ['error:I/O']);
	assert.deepEqual(with_({ st: 10 }, {}).filter((x) => x.includes('steal')), ['warning:steal']);
	assert.deepEqual(with_({}, { avail: t.mem.total * 0.09 }).filter((x) => x.endsWith(':쓸')), ['warning:쓸']);
	assert.deepEqual(with_({}, { avail: t.mem.total * 0.04 }).filter((x) => x.endsWith(':쓸')), ['error:쓸']);
	assert.deepEqual(with_({}, { avail: t.mem.total * 0.1 }).filter((x) => x.endsWith(':쓸')), []);
});

it('RES 단위 (-e m·g 로 바꾼 것), 알아보기·홈 감지, 다른 글·긴 줄', () => {
	assert.deepEqual(['920', '1.5m', '2.25g', '1t', 'x'].map(resBytes), [920 * 1024, 1.5 * 1024 ** 2, 2.25 * 1024 ** 3, 1024 ** 4, null]);
	const big = read('debian-12.txt').replace(/^(\s+\d+ root\s+20\s+0\s+\d+)\s+920\b/m, '$1   1.5g');
	assert.equal(parseTop(big).procs.find((x) => x.res > 1024 ** 3).res, 1.5 * 1024 ** 3);
	for (const f of outs) {
		assert.ok(isTop(read(f)), f);
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'top', 92], f);
	}
	assert.equal(isTop('top - hello'), false);
	assert.equal(parseTop('nothing here'), null);
	const t0 = performance.now();
	parseTop('top - 07:03:16 up 1 day,  2:51,  0 user,  load average: 0.34, 2.79, 3.50\n' + 'Tasks: ' + '1 '.repeat(1e5));
	assert.ok(performance.now() - t0 < 300);
});

it('머리 줄(PID USER …)이 잘려 S·%CPU 칸이 없으면 프로세스 표는 비우고 위쪽 요약은 그대로 (좀비가 있어도 알림이 죽지 않는다)', () => {
	const t = read('ubuntu-24.04.txt');
	const cut = t.replace(/^(\s*PID\s+USER\s+PR\s+NI)\s.*$/m, '$1');
	assert.notEqual(cut, t);
	const r = parseTop(cut);
	assert.deepEqual(r.procs, []);
	assert.deepEqual(r.tasks, parseTop(t).tasks);
	assert.doesNotThrow(() => topHints({ ...r, tasks: { ...r.tasks, zombie: 1 } }));
});

it('Mem 줄의 단위를 모르면 바이트로 본다 (NaN 이 아니다)', () => {
	const r = parseTop(read('ubuntu-24.04.txt').replace(/^MiB Mem :/m, 'XiB Mem :'));
	assert.ok(Number.isFinite(r.mem.total), String(r.mem.total));
});

