import { it } from 'vitest';
// /server-tools 의 vmstat 읽기 (vmstat.ts). 정답: tests/fixtures/vmstat/make.sh 가 배포판 6가지 (procps-ng 3.3.10~4.0.4) 에서
// --cpus 1 컨테이너로 yes 2개를 돌리며 찍은 vmstat · -w · -t · -S M · -a 와 nproc·vmstat -V
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isVmstat, parseVmstat, samples, average, peak, vmstatHints } from '../../src/lib/vmstat.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/vmstat/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const outs = fs.readdirSync(D).filter((f) => f.endsWith('.txt') && !/\.(version|cpus)\.txt$/.test(f));
const distro = (f) => f.split('.').slice(0, -1).join('.').replace(/\.(wide|t|SM|a)$/, '');
const cpus = (f) => +read(`${distro(f)}.cpus.txt`).trim();

it('fixture: 배포판 6가지 × 5가지 찍는 법, procps-ng 4가지 버전', () => {
	assert.equal(outs.length, 30);
	assert.deepEqual([...new Set(fs.readdirSync(D).filter((f) => f.endsWith('.version.txt')).map((f) => /procps-ng (\S+)/.exec(read(f))[1]))].sort(), ['3.3.10', '3.3.17', '4.0.2', '4.0.4']);
});

it('칸과 줄: 머리 줄의 칸 그대로 (4.0.4 의 gu, -a 의 inact·active), 줄 수는 찍은 횟수, -t 는 시각까지', () => {
	for (const f of outs) {
		const v = parseVmstat(read(f));
		const ver = /procps-ng (\S+)/.exec(read(`${distro(f)}.version.txt`))[1];
		assert.equal(v.rows.length, /\.(wide|t|SM|a)\.txt$/.test(f) ? 3 : 4, f);
		assert.equal(v.active, f.endsWith('.a.txt'), f);
		assert.equal(v.cols.includes('buff'), !f.endsWith('.a.txt'), f);
		const head = read(f).split('\n').find((l) => /^\s*r\s+b\s/.test(l));
		assert.equal(v.cols.includes('gu'), /\bgu\b/.test(head), f);
		if (ver === '3.3.10' || ver === '3.3.17') assert.equal(v.cols.length, 17, f);
		assert.equal(v.times.length, f.endsWith('.t.txt') ? 3 : 0, f);
		for (const t of v.times) assert.match(t, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/, f);
		// CPU 칸은 합이 100 (반올림 차이만)
		for (const r of v.rows) assert.ok(Math.abs(r.us + r.sy + r.id + r.wa + r.st + (r.gu ?? 0) - 100) <= 3, `${f}: ${JSON.stringify(r)}`);
	}
});

it('부하 그대로: 첫 줄(부팅 뒤 평균)을 뺀 평균에서 CPU 1개 몫 = us+sy ≈ 100/nproc %, -S M 의 메모리는 KiB 의 1/1024', () => {
	for (const f of outs) {
		const v = parseVmstat(read(f));
		assert.equal(samples(v).length, v.rows.length - 1, f);
		const a = average(v);
		const want = 100 / cpus(f);
		assert.ok(Math.abs(a.us + a.sy - want) <= 3, `${f}: ${a.us + a.sy} vs ${want}`);
		assert.ok(v.rows[0].id > 90, `${f}: 첫 줄은 부팅 뒤 평균이라 거의 쉬는 중`);
		assert.ok(peak(v, 'r') >= 1, f);
	}
	for (const d of new Set(outs.map(distro))) {
		const k = parseVmstat(read(`${d}.txt`)).rows[1].swpd;
		const m = parseVmstat(read(`${d}.SM.txt`)).rows[1].swpd;
		assert.ok(Math.abs(k / 1024 - m) <= 1, `${d}: ${k} KiB vs ${m} MiB`);
	}
});

it('알림: 실제 출력은 컨테이너 안내만 (CPU 12개면 r 2 는 괜찮음), CPU 수를 1 로 주면 r 경고', () => {
	for (const f of outs) {
		const v = parseVmstat(read(f));
		assert.deepEqual(vmstatHints(v, cpus(f)).map((h) => h.level), ['info'], f);
	}
	const v = parseVmstat(read('rocky-9.txt'));
	const one = vmstatHints(v, 1).map((h) => `${h.level}:${h.title}`);
	assert.match(one[0], /^(warning|error):CPU 를 기다리는 프로세스가 평균 [\d.]+개 \(CPU 1개\)$/);
	assert.equal(vmstatHints(v).some((h) => /CPU 를 기다리는/.test(h.title)), false, 'CPU 수를 모르면 r 비교 안 함');
});

// 실제 출력의 둘째 줄부터 칸 하나를 바꿔 넣는다 (스왑·I/O 대기·steal·포화는 Docker Desktop 에서 일부러 만들기 어렵다)
const edit = (f, set) => {
	const lines = read(f).split('\n');
	const head = lines.findIndex((l) => /^\s*r\s+b\s/.test(l));
	const cols = lines[head].trim().split(/\s+/);
	return lines.map((l, i) => (i > head + 1 && /^\s*\d/.test(l) ? l.trim().split(/\s+/).map((x, k) => (cols[k] in set ? String(set[cols[k]]) : x)).join(' ') : l)).join('\n');
};

it('알림 문턱: 스왑 입출력 (합 1000 부터 오류), b ≥ 1, wa 20·40, st 10, idle < 10, 한 줄뿐이면 안내', () => {
	const lv = (set, title) => vmstatHints(parseVmstat(edit('debian-12.txt', set)), 12).find((h) => title.test(h.title))?.level ?? null;
	assert.deepEqual([lv({ si: 0, so: 0 }, /^스왑/), lv({ si: 10, so: 0 }, /^스왑/), lv({ si: 600, so: 400 }, /^스왑/)], [null, 'warning', 'error']);
	assert.deepEqual([lv({ b: 0 }, /^I\/O 를 기다리며/), lv({ b: 1 }, /^I\/O 를 기다리며/)], [null, 'warning']);
	assert.deepEqual([lv({ wa: 19 }, /^I\/O 대기/), lv({ wa: 20 }, /^I\/O 대기/), lv({ wa: 40 }, /^I\/O 대기/)], [null, 'warning', 'error']);
	assert.deepEqual([lv({ st: 9 }, /^steal/), lv({ st: 10 }, /^steal/)], [null, 'warning']);
	assert.deepEqual([lv({ id: 10 }, /^CPU 가 거의/), lv({ id: 9 }, /^CPU 가 거의/)], [null, 'warning']);
	assert.deepEqual([lv({ r: 24 }, /^CPU 를 기다리는/), lv({ r: 25 }, /^CPU 를 기다리는/), lv({ r: 13 }, /^CPU 를 기다리는/), lv({ r: 12 }, /^CPU 를 기다리는/)], ['warning', 'error', 'warning', null]);
	// 첫 줄(부팅 뒤 평균)의 스왑은 세지 않는다
	const first = read('debian-12.txt').split('\n');
	const i = first.findIndex((l) => /^\s*\d/.test(l));
	first[i] = first[i].replace(/^(\s*\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+\S+\s+\S+/, '$1 9999 9999');
	assert.equal(vmstatHints(parseVmstat(first.join('\n')), 12).some((h) => /^스왑/.test(h.title)), false);
	const single = read('debian-12.txt').split('\n').slice(0, 3).join('\n');
	assert.equal(vmstatHints(parseVmstat(single), 12)[0].title, '한 줄뿐: 부팅 뒤 평균입니다');
});

it('알아보기·홈 감지: 30개 모두 /server-tools CPU·I/O 탭, 다른 글·긴 줄', () => {
	for (const f of outs) {
		assert.ok(isVmstat(read(f)), f);
		const top = detect(read(f))[0];
		assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'vmstat', 92], f);
	}
	assert.equal(isVmstat('r b swpd'), false);
	assert.equal(parseVmstat(' r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st\nhello'), null);
	const t = performance.now();
	parseVmstat(' r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st\n' + '1 '.repeat(1e5));
	assert.ok(performance.now() - t < 300);
});
