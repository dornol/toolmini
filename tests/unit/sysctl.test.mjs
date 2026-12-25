// 커널 설정 읽기(sysctl.ts): tests/fixtures/sysctl 의 정답 (배포판 다섯 × 경우 둘, docker run --sysctl 로 건 값 · 같은 순간의 /proc/sys)
import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isSysctl, parseSysctl, sysctlHints, keyRows, fixConf, fixes } from '../../src/lib/sysctl.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/sysctl/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const DISTROS = ['debian-12', 'ubuntu-24.04', 'rocky-9', 'alpine-3.20', 'amazonlinux-2'];
const answer = (d, c) => new Map(read(`${d}.${c}.answer.txt`).trim().split('\n').map((l) => [l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1)]));
const titles = (h) => h.map((x) => x.title);

it('sysctl -a · sysctl <키...> 가 같은 순간의 /proc/sys 와 같다 (procps-ng 넷 · busybox)', () => {
	for (const d of DISTROS)
		for (const c of ['bad', 'good']) {
			const a = answer(d, c);
			for (const f of ['sysctl-a', 'sysctl-keys']) {
				const s = parseSysctl(read(`${d}.${c}.${f}.txt`));
				assert.equal(s.source, f === 'sysctl-a' ? 'all' : 'keys', `${d} ${c} ${f}`);
				for (const [k, v] of a) assert.equal(s.values.get(k), v, `${d} ${c} ${f} ${k}`);
			}
			assert.ok(parseSysctl(read(`${d}.${c}.sysctl-a.txt`)).values.size > 1000, d);
		}
});

it('경우마다 알림: bad 는 somaxconn·SYN 대기열·포트 1,001개(오류)·keepalive, good 은 그 넷이 없다', () => {
	for (const d of DISTROS) {
		const bad = sysctlHints(parseSysctl(read(`${d}.bad.sysctl-a.txt`)));
		assert.deepEqual(titles(bad).slice(0, 4), ['accept 대기열 상한 somaxconn 128', 'SYN 대기열 tcp_max_syn_backlog 128', '나가는 포트 1,001개 (ip_local_port_range 40000-41000)', 'keepalive 시작 7,200초'], d);
		assert.equal(bad[2].level, 'error');
		assert.match(bad[2].body, /초당 약 16개/);
		const good = sysctlHints(parseSysctl(read(`${d}.good.sysctl-a.txt`)));
		assert.ok(!titles(good).some((t) => /somaxconn|SYN|포트|keepalive/.test(t)), `${d} ${titles(good)}`);
		// 키만 찍은 것도 같은 알림 (vm.* 은 Docker VM 의 값이라 둘 다 같다)
		assert.deepEqual(titles(sysctlHints(parseSysctl(read(`${d}.bad.sysctl-keys.txt`)))), titles(bad), d);
	}
});

it('표와 고치기 설정: 문제 키만 /etc/sysctl.d 로', () => {
	const s = parseSysctl(read('debian-12.bad.sysctl-a.txt'));
	const rows = keyRows(s);
	assert.deepEqual(rows[0], ['net.core.somaxconn', '128', 'listen() backlog 상한 (accept 대기열)', '4096 (커널 5.4 전 128)']);
	assert.ok(rows.some(([k, v]) => k === 'net.ipv4.ip_local_port_range' && v === '40000 41000'));
	const conf = fixConf(s);
	assert.match(conf, /^# \/etc\/sysctl\.d\/99-server\.conf/);
	assert.ok(conf.includes('net.core.somaxconn = 4096\nnet.ipv4.tcp_max_syn_backlog = 4096\nnet.ipv4.ip_local_port_range = 10240 65000'));
	// 고친 설정을 다시 읽으면 그 키들의 알림이 없어진다
	const fixed = parseSysctl(conf);
	assert.equal(fixed.source, 'conf');
	assert.deepEqual(fixes(fixed), []);
	assert.equal(fixConf(parseSysctl(read('debian-12.good.sysctl-keys.txt'))).split('\n').length, 2); // swappiness 하나
});

it('sysctl.conf 모양: 주석 # ; · 키=값 · 앞의 - · 경로(/) 이름 · 같은 키는 뒤의 것', () => {
	const s = parseSysctl(['# 튜닝', '; 옛 주석', 'net.core.somaxconn=512', '-net.ipv4.tcp_tw_recycle = 1', 'net/ipv4/tcp_syncookies = 0', '', 'vm.swappiness = 60', 'vm.swappiness = 1'].join('\n'));
	assert.equal(s.source, 'conf');
	assert.deepEqual([...s.values], [['net.core.somaxconn', '512'], ['net.ipv4.tcp_tw_recycle', '1'], ['net.ipv4.tcp_syncookies', '0'], ['vm.swappiness', '1']]);
	assert.deepEqual(titles(sysctlHints(s)), ['accept 대기열 상한 somaxconn 512', 'SYN cookies 꺼짐 (tcp_syncookies 0)', 'tcp_tw_recycle 켜짐']);
});

it('호스트 값 알림 (Docker 로 못 바꾸는 vm·fs·kernel): overcommit 2 · max_map_count · file-max · pid_max · tw_reuse', () => {
	const h = sysctlHints(parseSysctl('vm.overcommit_memory = 2\nvm.overcommit_ratio = 80\nvm.max_map_count = 65530\nfs.file-max = 65536\nkernel.pid_max = 32768\nvm.swappiness = 1\nnet.ipv4.ip_local_port_range = 32768\t60999\nnet.ipv4.tcp_tw_reuse = 0'));
	assert.deepEqual(titles(h), ['메모리 약속 엄격 (overcommit_memory 2)', '메모리 매핑 상한 max_map_count 65,530', '시스템 전체 열린 파일 상한 fs.file-max 65,536', 'PID 상한 kernel.pid_max 32,768']);
	assert.match(h[0].body, /RAM 의 80%/);
	// 기본 포트 범위(28,232개)는 알리지 않는다
	assert.ok(!titles(h).some((t) => t.includes('포트')));
	const narrow = sysctlHints(parseSysctl('net.ipv4.ip_local_port_range = 50000 60000\nnet.ipv4.tcp_tw_reuse = 0'));
	assert.equal(narrow[0].level, 'warning');
	assert.match(narrow[0].body, /tcp_tw_reuse 도 0/);
	assert.deepEqual(titles(sysctlHints(parseSysctl('net.core.somaxconn = 4096\nvm.swappiness = 1'))), ['눈에 띄는 커널 설정 문제 없음']);
});

it('다른 붙여넣기는 sysctl 이 아니다 (Java 시스템 속성·Spring 설정·env)', () => {
	for (const f of ['showsettings/17-cpu1_5.all.txt', 'config/boot3-values.properties.spring.txt', 'config/env-keys.txt', 'netstat/debian-12.clean.nstat.txt'])
		assert.equal(isSysctl(fs.readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8')), false, f);
	assert.equal(isSysctl('net.core.somaxconn = 128'), false); // 한 줄은 너무 적다
	assert.equal(isSysctl('user.home = /root\nuser.dir = /app\njava.version = 21\nos.name = Linux\nfile.encoding = UTF-8'), false);
	assert.equal(parseSysctl('hello'), null);
});

it('홈 감지: sysctl -a · 키 · sysctl.conf 모두 커널 설정 탭으로', () => {
	for (const t of [read('rocky-9.bad.sysctl-a.txt'), read('alpine-3.20.bad.sysctl-keys.txt'), '# x\nnet.core.somaxconn=1024\nvm.swappiness=10\n']) {
		const r = detect(t)[0];
		assert.deepEqual([r?.slug, r?.target], ['server-tools', 'sysctl']);
	}
});
