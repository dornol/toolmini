import { it } from 'vitest';
// /server-tools 의 iostat -x 읽기 (iostat.ts). 정답: tests/fixtures/iostat/make.sh 가 배포판 6가지 (sysstat 10.1.5~12.7.5) 에서
// 볼륨에 dd oflag=direct 로 쓰며 찍은 iostat -x · -xk · -xm · -xz. 장치 줄 안의 칸끼리 맞는지(처리량 = 요청 수 × 요청 크기)로 읽기를 확인한다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isIostat, parseIostat, iostatHints, busy, fmtRate } from '../../src/lib/iostat.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/iostat/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const outs = fs.readdirSync(D).filter((f) => f.endsWith('.txt') && !f.endsWith('.ver.txt'));
const distro = (f) => f.replace(/\.x[kmz]?\.txt$/, '');
const ver = (f) => /sysstat version (\S+)/.exec(read(`${distro(f)}.ver.txt`))[1];
// 마지막 보고의 장치 줄을 칸 이름 그대로
const lastRows = (f) => {
	const L = read(f).split('\n');
	const h = L.map((l, i) => (/^Device/.test(l) ? i : -1)).filter((i) => i >= 0).at(-1);
	const cols = L[h].trim().split(/\s+/);
	const rows = [];
	for (let j = h + 1; j < L.length && L[j].trim(); j++) rows.push(Object.fromEntries(L[j].trim().split(/\s+/).map((v, k) => [cols[k], k ? +v : v])));
	return rows;
};

it('fixture: 6가지 × 4가지 = 24개, sysstat 5가지 버전 (옛 칸 10.1.5 와 새 칸 12.x)', () => {
	assert.equal(outs.length, 24);
	assert.deepEqual([...new Set(outs.map(ver))].sort(), ['10.1.5', '12.5.4', '12.6.1', '12.6.2', '12.7.5']);
});

it('보고·장치: 보고 2개 중 마지막, -z 가 아니면 vda·vdb 둘 다, 옛 칸은 10.1.5 만, CPU 수는 머리 줄의 (12 CPU)', () => {
	for (const f of outs) {
		const s = parseIostat(read(f));
		assert.equal(s.reports, 2, f);
		assert.equal(s.cpus, 12, f);
		assert.equal(s.old, ver(f) === '10.1.5', f);
		assert.deepEqual(s.devices.map((d) => d.name), lastRows(f).map((r) => r.Device ?? r['Device:']), f);
		if (!f.endsWith('.xz.txt')) assert.deepEqual(s.devices.map((d) => d.name), ['vda', 'vdb'], f);
		else assert.ok(s.devices.every(busy), `${f}: -z 는 쉰 장치를 뺀다`);
		const c = read(f).split('\n');
		const i = c.map((l, k) => (/^avg-cpu/.test(l) ? k : -1)).filter((k) => k >= 0).at(-1);
		assert.equal(s.cpu.iowait, +c[i + 1].trim().split(/\s+/)[3], f);
	}
});

it('단위: 처리량 = 요청 수 × 요청 크기 (새 칸 wareq-sz kB, 옛 칸 avgrq-sz 섹터), -m 은 MB 를 바이트로', () => {
	let checked = 0;
	for (const f of outs) {
		const s = parseIostat(read(f));
		for (const [k, raw] of lastRows(f).entries()) {
			const d = s.devices[k];
			if (d.ws < 1) continue;
			checked++;
			if (s.old) {
				const per = (d.rBps + d.wBps) / (d.rs + d.ws) / 512;
				assert.ok(Math.abs(per - raw['avgrq-sz']) / raw['avgrq-sz'] < 0.02, `${f} ${d.name}: ${per} vs ${raw['avgrq-sz']}`);
			} else {
				const per = d.wBps / d.ws / 1024;
				// -m 은 MB 를 소수 둘째 자리까지만 찍어 오차가 크다
				assert.ok(Math.abs(per - raw['wareq-sz']) / raw['wareq-sz'] < (f.endsWith('.xm.txt') ? 0.05 : 0.01), `${f} ${d.name}: ${per} vs ${raw['wareq-sz']}`);
			}
			assert.equal(d.wAwait, raw.w_await, f);
			assert.equal(d.queue, raw['aqu-sz'] ?? raw['avgqu-sz'], f);
			assert.equal(d.util, raw['%util'], f);
		}
	}
	assert.ok(checked >= 18, `쓰기가 잡힌 장치 ${checked}개`);
	// 배포판마다 적어도 하나는 쓰기가 잡혔다 (dd 가 볼륨에 씀)
	for (const d of new Set(outs.map(distro))) assert.ok(outs.filter((f) => distro(f) === d).some((f) => parseIostat(read(f)).devices.some((x) => x.ws > 100)), d);
	// 섹터 단위 (-k 없는 옛 iostat 의 rsec/s·wsec/s): Amazon Linux 2 의 kB 를 섹터(512바이트)로 바꿔 넣으면 같은 바이트
	const am = read('amazonlinux-2.x.txt');
	const sec = am.replace(/rkB\/s(\s+)wkB\/s/g, 'rsec/s$1wsec/s').replace(/^(vd[ab](?:\s+\S+){4}\s+)(\S+)(\s+)(\S+)/gm, (_, h, r, sp, w) => `${h}${(+r * 2).toFixed(2)}${sp}${(+w * 2).toFixed(2)}`);
	assert.deepEqual(parseIostat(sec).devices.map((d) => Math.round(d.wBps)), parseIostat(am).devices.map((d) => Math.round(d.wBps)));
	assert.deepEqual([fmtRate(512), fmtRate(3 * 1024 ** 2), fmtRate(5.5 * 1024 ** 3)], ['0.5 KiB/s', '3 MiB/s', '5.5 GiB/s']);
});

it('알림: %util 이 100 을 넘는 실제 출력이 있다 (virtio) → 포화가 아니라는 안내, await 20ms·100ms 문턱, iowait·steal, 보고 하나뿐', () => {
	const over = outs.filter((f) => parseIostat(read(f)).devices.some((d) => d.util > 100));
	assert.ok(over.length >= 2, over.join());
	for (const f of over) assert.ok(iostatHints(parseIostat(read(f))).some((h) => h.level === 'info' && /%util 1\d\d/.test(h.title)), f);
	// 90 부터 안내 (Amazon Linux 2 의 94.36), 90 아래는 없음
	const am = parseIostat(read('amazonlinux-2.x.txt'));
	assert.ok(iostatHints(am).some((h) => /^vda: %util 94[.,]36$/.test(h.title)));
	assert.equal(iostatHints({ ...am, devices: [{ ...am.devices[0], util: 89.9 }] }).some((h) => /%util/.test(h.title)), false);
	// 실제로 느렸던 것: Ubuntu -xz 의 w_await 105ms
	const slow = parseIostat(read('ubuntu-24.04.xz.txt'));
	assert.equal(iostatHints(slow)[0].level, 'error');
	assert.match(iostatHints(slow)[0].title, /^vda: 요청 하나에 105[.,]55ms/);
	const base = parseIostat(read('rocky-9.x.txt'));
	const lv = (dev, cpu = {}) => iostatHints({ ...base, cpu: { ...base.cpu, ...cpu }, devices: [{ ...base.devices[0], ...dev }] }).filter((h) => h.level !== 'info').map((h) => `${h.level}:${h.title.split(' ')[0]}`);
	assert.deepEqual([lv({ wAwait: 19.9 }), lv({ wAwait: 20 }), lv({ rAwait: 100 }), lv({ wAwait: 500, ws: 0, rs: 0 })], [[], ['warning:vda:'], ['error:vda:'], []]);
	assert.deepEqual([lv({}, { iowait: 20 }), lv({}, { iowait: 40 }), lv({}, { steal: 10 }), lv({}, { iowait: 19.9, steal: 9.9 })], [['warning:iowait'], ['error:iowait'], ['warning:steal'], []]);
	assert.equal(iostatHints({ ...base, reports: 1 })[0].title, '보고가 하나뿐: 부팅 뒤 평균입니다');
	assert.ok(iostatHints(base).at(-1).title.startsWith('컨테이너 안에서 찍었다면'));
});

it('알아보기·홈 감지: 24개 모두 /server-tools 디스크 I/O 탭, 다른 글·긴 줄', () => {
	for (const f of outs) {
		assert.ok(isIostat(read(f)), f);
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'iostat', 92], f);
	}
	assert.equal(isIostat('Device r/s'), false);
	assert.equal(parseIostat('hello'), null);
	const t = performance.now();
	parseIostat('Device            r/s     w/s  %util\n' + 'x '.repeat(1e5));
	assert.ok(performance.now() - t < 300);
});
