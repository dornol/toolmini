import { it } from 'vitest';
// /server-tools 디스크 탭의 df 읽기 (linuxdisk.ts). 정답: tests/fixtures/df/make.sh 가 GNU coreutils 4개·BusyBox 2개 배포판 컨테이너에서
// 찍은 df -h/-hT/-i/-P/-B1/옵션 없음과, 같은 마운트의 stat -f (statvfs: 블록 크기·전체·남음·쓸 수 있음·inode)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isDf, parseDf, usePct, pseudo, dfHints } from '../../src/lib/linuxdisk.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/df/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const files = fs.readdirSync(D).filter((f) => /\.df-/.test(f));
const distro = (f) => f.split('.df-')[0];
const flavor = (f) => (/^(alpine|busybox)/.test(f) ? 'busybox' : 'gnu');
/** stat -f「이름 블록크기 전체 남음 쓸수있음 inode전체 inode남음」 → df 가 셈하는 값 */
function statfs(d) {
	const out = {};
	for (const l of read(`${d}.statfs.txt`).trim().split('\n')) {
		const [n, bs, b, fr, a, c, ff] = l.split(' ').map((x, i) => (i ? +x : x));
		out[n] = { blocks: { size: bs * b, used: bs * (b - fr), avail: bs * a }, inodes: { size: c, used: c - ff, avail: ff } };
	}
	return out;
}
/** -h 가 찍은 자리: GNU 는 10 미만이면 소수 한 자리·그 위는 정수 (올림), busybox 는 늘 한 자리 */
const humanTol = (v) => {
	const m = /^(\d+)(?:[.,](\d))?([KMGTPE])?$/.exec(v);
	const unit = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }[m[3]] ?? 1;
	return (m[2] !== undefined ? 0.1 : 1) * unit;
};

it('fixture: 배포판 6개 × 옵션 6가지 = 36개, 이 기계의 디스크(폴더 마운트)는 들어 있지 않다', () => {
	assert.equal(files.length, 36);
	for (const f of files) assert.doesNotMatch(read(f), /host_mark|\/Users|\/w$/m, f);
});

it('값: 크기를 정한 tmpfs 세 곳(/full·/inodes·/half)은 statvfs 와 같다 (-B1·-i 는 그대로, 1K 블록은 1KiB, -h 는 찍힌 자리 안)', () => {
	let n = 0;
	for (const f of files) {
		const d = parseDf(read(f));
		const st = statfs(distro(f));
		const raw = read(f).split('\n');
		for (const m of ['/full', '/inodes', '/half']) {
			const r = d.rows.find((x) => x.mount === m);
			const want = st[m][d.kind];
			const toks = raw.find((l) => l.trim().endsWith(` ${m}`)).trim().split(/\s+/);
			for (const k of ['size', 'used', 'avail']) {
				const tol = d.human ? humanTol(toks[toks.length - 5 + ['size', 'used', 'avail'].indexOf(k)]) : /df-(B1|i)\./.test(f) ? 0 : 1024;
				assert.ok(Math.abs(r[k] - want[k]) <= tol, `${f} ${m} ${k}: ${r[k]} vs ${want[k]} (±${tol})`);
			}
			n++;
		}
	}
	assert.equal(n, 36 * 3);
});

it('Use%: 정확한 크기(-B1·-P·1K·-i)로 셈하면 GNU 는 올림·BusyBox 는 반올림이 df 가 찍은 % 와 모든 줄에서 같다 (다른 규칙은 어딘가에서 어긋남)', () => {
	const other = { gnu: 'busybox', busybox: 'gnu' };
	let checked = 0,
		otherMiss = 0;
	for (const f of files.filter((f) => !/df-hT?\./.test(f))) {
		const d = parseDf(read(f));
		for (const r of d.rows) {
			if (r.pct === null) continue;
			assert.equal(r.pct, usePct(r.used, r.avail, flavor(f)), `${f} ${r.mount}`);
			if (r.pct !== usePct(r.used, r.avail, other[flavor(f)])) otherMiss++;
			checked++;
		}
	}
	assert.ok(checked > 200 && otherMiss > 0, `${checked} ${otherMiss}`);
	assert.equal(usePct(0, 0, 'gnu'), null);
	assert.deepEqual([usePct(1, 199, 'gnu'), usePct(1, 199, 'busybox')], [1, 1]);
	assert.deepEqual([usePct(1, 299, 'gnu'), usePct(1, 299, 'busybox')], [1, 0]);
});

it('알림: 모든 파일이 /full 디스크 96% 또는 /inodes inode 96% 를 오류로, /proc·/sys 아래 inode 100% 는 빼고, 같은 장치는 한 번만', () => {
	for (const f of files) {
		const d = parseDf(read(f));
		const h = dfHints(d);
		const errs = h.filter((x) => x.level === 'error').map((x) => x.title);
		if (d.kind === 'inodes') assert.deepEqual(errs.map((t) => t.split(' (')[0]), ['/inodes inode 96%'], f);
		else assert.deepEqual(errs.map((t) => t.split(' (')[0]), ['/full 디스크 96%'], f);
		assert.ok(!h.some((x) => /^\/(proc|sys)/.test(x.title)), f);
		assert.ok(h.some((x) => x.title === '컨테이너 안에서 찍은 df 입니다 (/ 가 overlay)'), f);
		// overlay 의 / 는 ext4 라 5% 예약: Size − Used − Avail 안내 (inode 에는 없음)
		assert.equal(h.some((x) => /^\/: Size − Used − Avail = /.test(x.title)), d.kind === 'blocks', f);
	}
	assert.ok(pseudo({ mount: '/proc/scsi', size: 4096 }) && pseudo({ mount: '/sys/firmware', size: 1 }) && !pseudo({ mount: '/inodes', size: 200 }));
	// 경고(90~94%) 와 남은 0
	const H = 'Filesystem     1K-blocks     Used Available Use% Mounted on';
	const lv = (rows) => dfHints(parseDf([H, ...rows].join('\n'))).filter((x) => x.level !== 'info').map((x) => x.level);
	assert.deepEqual(lv(['/dev/sda1 1000 910 90 91% /data']), ['warning']);
	assert.deepEqual(lv(['/dev/sda1 1000 890 110 89% /data']), []);
	assert.deepEqual(lv(['/dev/sda1 1000 950 0 100% /data', '/dev/sda1 1000 950 0 100% /data2']), ['error']);
	// 예약 안내는 Size − Used − Avail 이 1% 넘을 때만 (반올림 몇 블록은 아님)
	const res = (rows) => dfHints(parseDf([H, ...rows].join('\n'))).some((x) => /Size − Used − Avail/.test(x.title));
	assert.deepEqual([res(['/dev/sda1 1000 500 499 51% /data']), res(['/dev/sda1 1000 500 450 53% /data'])], [false, true]);
});

it('형식: GNU 의 긴 장치 이름 줄넘김, 빈칸 있는 마운트, -T 의 종류 열, 「-」 사용률, 1M 블록', () => {
	const wrapped = parseDf('Filesystem           1K-blocks    Used Available Use% Mounted on\n/dev/mapper/very--long--volume--group-root\n                      51475068 4672012  44165232  10% /\ntmpfs                  4027560       0   4027560   0% /dev/shm');
	assert.deepEqual(wrapped.rows.map((r) => [r.fs, r.mount, r.size]), [['/dev/mapper/very--long--volume--group-root', '/', 51475068 * 1024], ['tmpfs', '/dev/shm', 4027560 * 1024]]);
	const sp = parseDf('Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/sdb1 100 10 90 10% /media/usb disk');
	assert.equal(sp.rows[0].mount, '/media/usb disk');
	const typed = parseDf(read('debian-bookworm.df-hT.txt'));
	assert.equal(typed.rows.find((r) => r.mount === '/').type, 'overlay');
	assert.equal(typed.rows.find((r) => r.mount === '/etc/hosts').type, 'ext4');
	const dash = parseDf('Filesystem      Inodes IUsed IFree IUse% Mounted on\n/dev/sdc1            0     0     0     - /btrfs');
	assert.equal(dash.rows[0].pct, null);
	assert.equal(parseDf('Filesystem     1M-blocks  Used Available Use% Mounted on\n/dev/sda1          100    50        50  50% /').rows[0].size, 100 * 1024 ** 2);
});

it('알아보기·홈 감지: 36개 모두 /server-tools 디스크 탭, 비슷한 글은 아니다', () => {
	for (const f of files) {
		assert.ok(isDf(read(f)), f);
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'disk', 92], f);
	}
	assert.equal(isDf('Filesystem is full\nMounted on /'), false);
	assert.equal(isDf('Filesystem Size Used Avail Use% Mounted on'), false);
	assert.equal(parseDf('Filesystem Size Used Avail Use% Mounted on\nfoo bar baz'), null);
	const t = performance.now();
	parseDf('Filesystem Size Used Avail Use% Mounted on\n' + 'a '.repeat(1e5));
	isDf('Filesystem ' + ' '.repeat(1e5) + 'x');
	assert.ok(performance.now() - t < 300);
});
