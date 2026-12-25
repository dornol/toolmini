import { it } from 'vitest';
// /server-tools 한도 탭의 ulimit -a/-aH · /proc/<pid>/limits 읽기 (ulimit.ts). 정답: tests/fixtures/ulimit/make.sh 가
// docker run --ulimit nofile=1024:4096 nproc=512:1024 core=1MiB:2MiB fsize=1GiB:2GiB memlock=64KiB:128KiB 로 띄워 찍은
// bash 4.2·5.0·5.2, dash, busybox ash, zsh 의 출력과 같은 컨테이너의 /proc/self/limits, 같은 한도로 띄운 JVM 의 /proc/<pid>/limits
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isLimits, parseLimits, mergeHard, limitHints, scale, LABEL } from '../../src/lib/ulimit.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/ulimit/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const SHELLS = { 'bash-4.2': 'bash', 'bash-5.0': 'bash', 'bash-5.2': 'bash', dash: 'dash', 'busybox-ash': 'busybox', zsh: 'zsh' };
const MiB = 1024 ** 2;
/** docker run --ulimit 으로 준 값 (바이트·개수): [소프트, 하드] */
const GIVEN = { nofile: [1024, 4096], nproc: [512, 1024], core: [MiB, 2 * MiB], fsize: [1024 * MiB, 2048 * MiB], memlock: [64 * 1024, 128 * 1024] };

it('fixture: 셸 6개 × (-a·-aH·/proc) + JVM 4개 = 22개', () => {
	assert.equal(fs.readdirSync(D).filter((f) => f.endsWith('.txt')).length, 22);
	for (const sh of Object.keys(SHELLS)) for (const k of ['ulimit-a', 'ulimit-aH', 'limits']) assert.ok(read(`${sh}.${k}.txt`).length > 100, `${sh}.${k}`);
});

it('/proc/<pid>/limits: 소프트·하드가 docker --ulimit 으로 준 값 그대로', () => {
	for (const sh of Object.keys(SHELLS)) {
		const p = parseLimits(read(`${sh}.limits.txt`));
		assert.equal(p.source, 'proc');
		for (const [k, [s, h]] of Object.entries(GIVEN)) assert.deepEqual([p.soft[k], p.hard[k]], [s, h], `${sh} ${k}`);
		assert.equal(Object.keys(p.soft).length, 16, sh);
	}
});

it('ulimit -a·-aH: 셸마다 이름·모양이 달라도 바이트로 바꾸면 같은 컨테이너의 /proc 과 모든 칸이 같다 (blocks 는 bash 1024 · 나머지 512)', () => {
	for (const [sh, kind] of Object.entries(SHELLS)) {
		const p = parseLimits(read(`${sh}.limits.txt`));
		const a = parseLimits(read(`${sh}.ulimit-a.txt`));
		const h = parseLimits(read(`${sh}.ulimit-aH.txt`), true);
		assert.deepEqual([a.shell, h.shell, a.source], [kind, kind, 'ulimit'], sh);
		assert.deepEqual(a.hard, {}, sh);
		assert.deepEqual(h.soft, {}, sh);
		let n = 0;
		for (const k of Object.keys(a.soft)) if (k in p.soft) assert.equal(a.soft[k], p.soft[k], `${sh} soft ${k}`), n++;
		for (const k of Object.keys(h.hard)) if (k in p.hard) assert.equal(h.hard[k], p.hard[k], `${sh} hard ${k}`);
		assert.ok(n >= 11, `${sh}: ${n}칸`);
		for (const [k, [s, hh]] of Object.entries(GIVEN)) assert.deepEqual([a.soft[k], h.hard[k]], [s, hh], `${sh} ${k}`);
		// 찍힌 숫자 자체: core 1MiB 는 bash 1024 blocks, 나머지 2048 blocks
		const coreRaw = +/(?:core|coredump)\D*?(\d+)\s*$/m.exec(read(`${sh}.ulimit-a.txt`))[1];
		assert.equal(coreRaw, kind === 'bash' ? 1024 : 2048, sh);
		const m = mergeHard(a, h);
		assert.deepEqual([m.soft.nofile, m.hard.nofile], [1024, 4096], sh);
	}
	assert.deepEqual([scale('core', 1024, 'bash'), scale('core', 2048, 'dash'), scale('stack', 8192, 'zsh'), scale('nofile', 1024, 'bash'), scale('as', null, 'bash')], [MiB, MiB, 8 * MiB, 1024, null]);
});

it('JVM: 기본값(-XX:+MaxFDLimit)은 열린 파일 소프트를 하드(4096)까지 올리고 -XX:-MaxFDLimit 이면 그대로, 스레드(nproc)는 안 올린다 — 알림이 그것을 말한다', () => {
	for (const v of [17, 21]) {
		const on = parseLimits(read(`java-${v}-maxfd-on.limits.txt`));
		const off = parseLimits(read(`java-${v}-maxfd-off.limits.txt`));
		assert.deepEqual([on.soft.nofile, on.hard.nofile, off.soft.nofile, off.hard.nofile], [4096, 4096, 1024, 4096], `JDK ${v}`);
		assert.deepEqual([on.soft.nproc, off.soft.nproc], [512, 512], `JDK ${v}`);
	}
	// 셸 한도(소프트 1024 · 하드 4096) → 경고는 실제로 걸리는 하드 4096 으로, 「Java 는 하드까지 올림」 안내
	const h = limitHints(mergeHard(parseLimits(read('bash-5.2.ulimit-a.txt')), parseLimits(read('bash-5.2.ulimit-aH.txt'), true)));
	assert.match(h[0].title, /^열린 파일 한도가 4,096 입니다 \(소프트 1,024 · 하드 4,096\)$/);
	assert.ok(h.some((x) => /^Java 는 열린 파일 소프트 한도\(1,024\)를 하드\(4,096\)까지/.test(x.title)));
	assert.ok(h.some((x) => x.level === 'warning' && x.title === '프로세스·스레드 한도가 512 입니다'));
	// -a 만 있으면 하드도 보라고
	assert.ok(limitHints(parseLimits(read('dash.ulimit-a.txt'))).some((x) => x.title === '하드 한도도 보세요 (ulimit -aH)'));
});

it('알림 문턱: 열린 파일 65536·스레드 4096 이상은 경고 없음, unlimited 도, core 0 은 안내', () => {
	const P = (rows) => parseLimits(['Limit                     Soft Limit           Hard Limit           Units', ...rows].join('\n'));
	const lv = (l) => limitHints(l).filter((x) => x.level !== 'info').map((x) => x.title);
	assert.deepEqual(lv(P(['Max open files            65536                65536                files', 'Max processes             unlimited            unlimited            processes'])), []);
	assert.deepEqual(lv(P(['Max open files            65535                65535                files'])), ['열린 파일 한도가 65,535 입니다']);
	assert.deepEqual(lv(P(['Max processes             4095                 4095                 processes'])).length, 1);
	assert.ok(limitHints(P(['Max core file size        0                    unlimited            bytes'])).some((x) => x.title === '코어 덤프가 꺼져 있습니다 (core 0)'));
	assert.ok(!limitHints(P(['Max core file size        unlimited            unlimited            bytes'])).some((x) => /코어/.test(x.title)));
	assert.ok(Object.values(LABEL).every((x) => x.length > 1));
});

it('알아보기·홈 감지: 22개 모두 /server-tools 한도 탭, 비슷한 글은 아니다', () => {
	for (const f of fs.readdirSync(D).filter((f) => f.endsWith('.txt'))) {
		assert.ok(isLimits(read(f)), f);
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'limits', 92], f);
	}
	assert.equal(isLimits('open files (-n) 1024'), false);
	assert.equal(isLimits('process 12\nnofiles 3'), false);
	assert.equal(parseLimits('hello\nworld'), null);
	const t = performance.now();
	isLimits('open files' + ' '.repeat(1e5) + '(-n) x');
	parseLimits('a'.repeat(1e5) + ' (kbytes, -d) unlimited!');
	parseLimits('Max open files' + ' '.repeat(1e5) + 'x');
	assert.ok(performance.now() - t < 300);
});
