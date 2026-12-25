import { it } from 'vitest';
// /server-tools 메모리 탭의 free·/proc/meminfo 읽기 (linuxmem.ts). 정답: tests/fixtures/linuxmem/make.sh 가 7개 배포판 컨테이너에서
// 같은 때 찍은 /proc/meminfo (free 가 읽는 원본) 와 free -b/-k/-m/-h/-w/-t, free -V
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isFree, isMeminfo, parseFree, parseMeminfo, usedBy, newUsedFormula, guessUnit, memHints } from '../../src/lib/linuxmem.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/linuxmem/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const distros = fs.readdirSync(D).filter((f) => f.endsWith('.meminfo')).map((f) => f.replace('.meminfo', ''));
const frees = fs.readdirSync(D).filter((f) => /\.free-\w\.txt$/.test(f));
const MiB = 1024 ** 2;
/** meminfo 를 찍은 뒤 free 를 찍기까지 메모리가 움직인 만큼 (실측 최대 14MB) */
const DRIFT = 20 * MiB;
/** -h 의 반올림: 「7.7Gi」 는 0.05 GiB 안쪽 */
const shownTol = (token, guessed) => {
	const m = /^\d+(?:\.(\d+))?([BKMGT])?/.exec(token);
	const unit = { B: 1, K: 1024, M: MiB, G: 1024 ** 3, T: 1024 ** 4 }[m[2] ?? guessed];
	return (m[1] ? 10 ** -m[1].length : 1) * unit;
};

it('fixture: 배포판 7개 (procps-ng 3.3.10·3.3.16·3.3.17·4.0.2·4.0.4, BusyBox 1.36 둘), free 38개, 컨테이너 한도 512MiB', () => {
	assert.equal(distros.length, 7);
	assert.equal(frees.length, 38);
	const vers = distros.map((d) => read(`${d}.version.txt`).trim().replace(/\(.*\)/, '').trim()).sort();
	assert.deepEqual(vers, ['BusyBox v1.36.1  multi-call binary.', 'BusyBox v1.36.1  multi-call binary.', 'free from procps-ng 3.3.10', 'free from procps-ng 3.3.16', 'free from procps-ng 3.3.17', 'free from procps-ng 4.0.2', 'free from procps-ng 4.0.4']);
	for (const d of distros) assert.equal(read(`${d}.limit.txt`).trim(), '536870912', d);
});

it('free 와 meminfo: total·free·buff/cache·available 이 같은 컨테이너의 /proc/meminfo 와 같다 (-b·-k 는 total 이 바이트까지, -h 는 찍힌 자리만큼)', () => {
	for (const f of frees) {
		const d = f.split('.free-')[0];
		const t = read(f);
		const r = parseFree(t);
		const miR = parseMeminfo(read(`${d}.meminfo`));
		const mi = miR.mem;
		const tokens = /^\s*Mem:\s+(.*)$/m.exec(t)[1].trim().split(/\s+/);
		const tol = Math.max(...tokens.map((x) => shownTol(x, r.guessedUnit))) + DRIFT;
		if (/free-[bktw]\./.test(f)) assert.equal(r.mem.total, mi.total, f);
		else assert.ok(Math.abs(r.mem.total - mi.total) <= shownTol(tokens[0], r.guessedUnit), f);
		for (const k of ['free', 'buffCache', 'available']) assert.ok(Math.abs(r.mem[k] - mi[k]) <= tol, `${f} ${k}: ${r.mem[k]} vs ${mi[k]}`);
		// -w 는 buffers 와 cache 를 따로 (cache = Cached + SReclaimable)
		if (f.includes('free-w')) {
			assert.ok(Math.abs(r.mem.buffers - mi.buffers) <= DRIFT && Math.abs(r.mem.cache - mi.cache) <= DRIFT, f);
			assert.equal(r.mem.buffCache, r.mem.buffers + r.mem.cache, f);
		}
		assert.ok(Math.abs(r.swap.total - miR.swap.total) <= tol && Math.abs(r.swap.used - miR.swap.used) <= tol, f);
	}
});

it('used: procps-ng 3.3.17 부터 total − available, 3.3.16 이전과 busybox 는 total − free − buff/cache (다른 공식은 100MiB 넘게 어긋남)', () => {
	const seen = { true: 0, false: 0 };
	for (const f of frees.filter((f) => !f.includes('free-h'))) {
		const d = f.split('.free-')[0];
		const nf = newUsedFormula(read(`${d}.version.txt`));
		assert.equal(typeof nf, 'boolean', d);
		const r = parseFree(read(f));
		const mi = parseMeminfo(read(`${d}.meminfo`)).mem;
		assert.ok(Math.abs(r.mem.used - usedBy(mi, nf)) <= DRIFT, `${f}: ${r.mem.used} vs ${usedBy(mi, nf)}`);
		assert.ok(Math.abs(r.mem.used - usedBy(mi, !nf)) > 100 * MiB, `${f}: 다른 공식과도 맞으면 시험이 공식을 가리지 못한다`);
		// 같은 출력의 다른 칸으로 셈해도 같다
		assert.ok(Math.abs(r.mem.used - usedBy(r.mem, nf)) <= 2 * MiB, f);
		seen[nf]++;
	}
	assert.ok(seen.true >= 10 && seen.false >= 10, JSON.stringify(seen));
	// meminfo 만 붙여 넣으면 새 공식 (MemTotal − MemAvailable)
	for (const d of distros) {
		const t = read(`${d}.meminfo`);
		const kb = (k) => +new RegExp(`^${k}:\\s+(\\d+) kB`, 'm').exec(t)[1] * 1024;
		assert.equal(parseMeminfo(t).mem.used, kb('MemTotal') - kb('MemAvailable'), d);
	}
	assert.deepEqual(['procps-ng 3.3.16', 'procps-ng 3.3.17', 'procps-ng 4.0.0', 'procps 3.2.8', 'BusyBox v1.36.1', 'zsh 5.9'].map(newUsedFormula), [false, true, true, false, false, null]);
});

it('단위: -h 는 글자로 (Gi·Mi 와 3.3.10·busybox 의 G·M), 나머지는 total 크기로 짐작하고 고르면 그 단위', () => {
	for (const f of frees) {
		const r = parseFree(read(f));
		const o = /free-(\w)\./.exec(f)[1];
		assert.equal(r.guessedUnit, { b: 'B', k: 'K', w: 'K', t: 'K', m: 'M', h: null }[o], f);
	}
	const k = read('debian-bookworm.free-k.txt');
	assert.equal(parseFree(k, 'M').mem.total, parseFree(k).mem.total * 1024);
	assert.deepEqual([guessUnit(7), guessUnit(7933), guessUnit(8124192), guessUnit(8319172608)], ['G', 'M', 'K', 'B']);
	// 경계: 2 TiB 기계의 -k (2^31) 는 아직 KiB, 4 GiB 기계의 -b (2^32) 부터 바이트
	assert.deepEqual([guessUnit(2 ** 31), guessUnit(2 ** 32), guessUnit(1023), guessUnit(1024)], ['K', 'B', 'G', 'M']);
});

it('알림: 이 기계(여유 많음)는 경고 없이 컨테이너 안내만, 합성으로 문턱·옛 형식', () => {
	for (const f of [...frees, ...distros.map((d) => `${d}.meminfo`)]) {
		const t = read(f);
		const r = isMeminfo(t) ? parseMeminfo(t) : parseFree(t);
		const h = memHints(r);
		assert.ok(!h.some((x) => x.level !== 'info'), `${f}: ${h.map((x) => x.title)}`);
		assert.ok(h.some((x) => x.title === '컨테이너 안에서 찍었다면 호스트 메모리입니다'), f);
	}
	const H = '              total        used        free      shared  buff/cache   available';
	const at = (avail, free = 100, swapUsed = 0) => parseFree(`${H}\nMem:           1000         100  ${free}           0         ${900 - free}  ${avail}\nSwap:          100  ${swapUsed}  ${100 - swapUsed}`, 'M');
	const lv = (r) => memHints(r).filter((x) => x.level !== 'info').map((x) => x.level);
	assert.deepEqual(lv(at(40)), ['error']);
	assert.deepEqual(lv(at(80)), ['warning']);
	assert.deepEqual(lv(at(500)), []);
	assert.deepEqual(lv(at(500, 100, 60)), ['warning']);
	// free 는 적어도 available 이 많으면 「괜찮다」 안내
	assert.ok(memHints(at(600, 50)).some((x) => /^free 는 .* 지만 쓸 수 있는 건/.test(x.title)));
	// 옛 procps 3.2: buffers·cached 열과 「-/+ buffers/cache」 줄 (available 대신)
	const old = parseFree('             total       used       free     shared    buffers     cached\nMem:       8124192    5422864    2701328          0     481808    3919824\n-/+ buffers/cache:    1021232    7102960\nSwap:      1048572     151832     896740');
	assert.deepEqual([old.mem.buffCache, old.mem.available], [(481808 + 3919824) * 1024, 7102960 * 1024]);
	// available 이 아예 없으면 meminfo 를 권한다
	const noAvail = parseFree('             total       used       free     shared    buffers     cached\nMem:       8124192    5422864    2701328          0     481808    3919824');
	assert.ok(memHints(noAvail).some((x) => x.title === 'available 열이 없습니다'));
	// meminfo: HugePages, Committed_AS > CommitLimit
	const mi = parseMeminfo(read('ubuntu-24.04.meminfo').replace(/^HugePages_Total:\s+\d+/m, 'HugePages_Total:     512').replace(/^Committed_AS:\s+\d+ kB/m, 'Committed_AS:   99999999 kB'));
	assert.equal(mi.extra.hugeTotal, 512 * 2048 * 1024);
	const titles = memHints(mi).map((x) => x.title);
	assert.ok(titles.some((x) => /^HugePages 로 1 GiB/.test(x)) && titles.some((x) => /^약속한 메모리/.test(x)), titles.join(' / '));
});

it('알아보기·홈 감지: 45개 모두 /server-tools 메모리 탭, 비슷한 글은 아니다', () => {
	for (const f of [...frees, ...distros.map((d) => `${d}.meminfo`)]) {
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'mem', 92], f);
	}
	assert.equal(isFree('total used free\nfoo'), false);
	assert.equal(isFree('              total        used        free\nSwap:  1 2 3'), false);
	assert.equal(isMeminfo('MemTotal: 123'), false);
	assert.equal(parseFree('total used free\nMem: a b c'), null);
	const t = performance.now();
	isFree('total used free ' + 'x '.repeat(1e5));
	parseFree('              total        used        free\nMem: ' + '1 '.repeat(1e5));
	parseMeminfo('MemTotal: ' + ' '.repeat(1e5) + 'x');
	assert.ok(performance.now() - t < 300);
});
