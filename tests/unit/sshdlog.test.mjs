import { it } from 'vitest';
// sshdlog.ts 단위 테스트. 실제 sshd 로그(../fixtures/sshd/log, make-log.sh 로 다시 만듦):
// Debian 13(OpenSSH 10.0, rsyslog ISO)·Ubuntu 24.04(9.6, ISO)·Rocky 9(9.9, /var/log/secure 전통 형식)·Alpine 3.22(10.0, busybox syslogd)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as L from '../../src/lib/sshdlog.ts';
import { SSHD_LOG_SAMPLES } from '../../src/lib/sshdlog-samples.ts';
const D = new URL('../fixtures/sshd/log/', import.meta.url).pathname;
const IMGS = ['trixie', 'u2404', 'rocky9', 'alpine'];
const read = (f) => fs.readFileSync(D + f + '.txt', 'utf8');
const A = (f) => L.analyze(read(f));
const res = (a) => a.conns.map((c) => c.result[0]).join('');
const bad = (a) => a.findings.filter((f) => f.level === 'error' || f.level === 'warning');
const one = (f) => {
	const a = A(f);
	const b = bad(a);
	assert.equal(b.length, 1, `${f}: ${a.findings.map((x) => x.title).join(' / ')}`);
	return b[0];
};
const t = (name, fn) => it(name, fn);

t('형식·서버 이름·기간·sshd-session(9.8+) 알아보기', () => {
	const fmt = { trixie: 'iso', u2404: 'iso', rocky9: 'syslog', alpine: 'busybox' };
	for (const i of IMGS) {
		const a = A(`${i}-all`);
		assert.equal(a.format, fmt[i], i);
		assert.deepEqual(a.hosts, ['srv01'], i);
		assert.ok(a.from && a.to && a.from !== a.to, i);
		assert.equal(a.sessionProc, i !== 'u2404', i);
		assert.ok(L.isSshdLog(read(`${i}-all`)), i);
	}
	assert.ok(!L.isSshdLog('hello\nworld'));
	assert.ok(!L.isSshdLog('Dec 20 01:30:06 srv01 CRON[812]: (root) CMD (run-parts /etc/cron.hourly)'));
});

t('로그인 성공: 방법·계정·키 지문, 로그인 뒤 다른 PID 의 줄도 같은 접속', () => {
	for (const i of IMGS) {
		let a = A(`${i}-ok-key`);
		assert.equal(res(a), 'o', i);
		assert.deepEqual([a.conns[0].user, a.conns[0].method, a.conns[0].ip], ['app', 'publickey', '203.0.113.11'], i);
		assert.match(a.conns[0].key, /^ED25519 SHA256:/);
		assert.ok(a.conns[0].closed, i);
		assert.deepEqual(bad(a), [], i);
		a = A(`${i}-ok-pw`);
		assert.equal(a.conns[0].method, 'password');
		assert.ok(a.findings.some((f) => /비밀번호로 로그인한 계정: pw/.test(f.title)), i);
	}
	// PAM 을 쓰는 배포판은 잠긴 계정도 키로 들어온다 (Alpine 은 막음)
	for (const i of ['trixie', 'u2404', 'rocky9']) assert.equal(res(A(`${i}-locked`)), 'o', i);
});

t('클라이언트에는 Permission denied 로만 보이는 거부 이유를 짚음', () => {
	for (const i of IMGS) {
		let f = one(`${i}-bad-home`);
		assert.match(f.title, /^lax: 디렉터리 \/home\/lax 의 권한 때문에 키 인증 거부 \(StrictModes\)/);
		assert.match(f.checks[1].cmd, /chmod go-w \/home\/lax /);
		assert.equal(f.tab, 'key');
		assert.match(one(`${i}-bad-akeys`).title, /파일 \/home\/lax2\/\.ssh\/authorized_keys 의 권한/);
		f = one(`${i}-deny-users`);
		assert.match(f.title, /^bob: 로그인 막힘 — DenyUsers 에 들어 있음/);
		assert.equal(f.tab, 'sshd');
		assert.match(f.checks[1].cmd, /sshd -T -C user=bob,host=\$\(hostname\),addr=203\.0\.113\.\d+/);
		assert.match(one(`${i}-deny-groups`).title, /^carol: .*DenyGroups/);
		assert.match(one(`${i}-allow-users`).title, /^pw: .*AllowUsers 에 없음/);
		f = one(`${i}-no-shell`);
		assert.match(f.title, /^nosh: .*로그인 셸이 없음/);
		assert.match(f.causes[0], /\/bin\/nonexistent/);
		assert.match(one(`${i}-root`).title, /^root 로그인 거부 \(PermitRootLogin\) 1건/);
		assert.match(one(`${i}-expired`).title, /^expired: 계정 만료로 로그인 막힘/);
		f = one(`${i}-chroot`);
		assert.match(f.title, /^sftp: 로그인 직후 끊김 — chroot 디렉터리 \/srv\/sftp/);
		assert.match(f.checks[1].cmd, /chown root:root \/srv\/sftp/);
		assert.match(one(`${i}-fwd-denied`).title, /^pw: -L·-D 포워딩을 서버 설정이 막음/);
		assert.match(one(`${i}-permitopen`).title, /^app: 터널 목적지 db\.example\.test:5432 를 PermitOpen 이 막음/);
		assert.match(one(`${i}-invalid-user`).title, /서버에 없는 계정으로 접속 시도: admin/);
		assert.match(one(`${i}-bad-pw`).title, /^pw: 비밀번호 틀림 1번$/);
		assert.match(one(`${i}-max-tries`).title, /^app: 인증 시도 횟수 초과/);
	}
	// Alpine(UsePAM 없음): adduser -D 로 만든 잠긴 계정은 키도 막힘
	const f = one('alpine-locked');
	assert.match(f.title, /^locked: 잠긴 계정이라 로그인 막힘/);
	assert.match(f.checks[1].cmd, /usermod -p '\*' locked/);
});

t('알고리즘 불일치: 종류별로, 클라이언트가 낸 목록에서 확장 표시는 뺌', () => {
	for (const i of IMGS) {
		let f = one(`${i}-kex`);
		assert.match(f.title, /키 교환\(KexAlgorithms\)/);
		assert.equal(f.facts[1], '클라이언트가 낸 목록: diffie-hellman-group14-sha256');
		assert.match(one(`${i}-hostkey-alg`).title, /호스트 키 형식/);
		f = one(`${i}-cipher`);
		assert.match(f.title, /암호\(Ciphers\)/);
		assert.match(f.checks[0].cmd, /grep -Ei '\^\(ciphers\)'/);
	}
});

t('INFO 로그의 키 거부는 이유가 없다고 말하고, VERBOSE 면 거부된 키 지문', () => {
	for (const i of IMGS) {
		let f = one(`${i}-unknown-key`);
		assert.match(f.title, /^app: 인증 중에 클라이언트가 끊음 — 서버 로그에 이유 없음/);
		assert.equal(f.tab, 'log');
		assert.ok(f.checks.some((c) => c.cmd === 'LogLevel VERBOSE'));
		f = one(`${i}-unknown-key-verbose`);
		assert.match(f.title, /^app: 등록되지 않은 키로 시도 \(1개\)/);
		assert.match(f.facts[0], /^거부된 키: ED25519 SHA256:/);
	}
});

t('무차별 대입·PerSourcePenalties·MaxStartups·스캐너', () => {
	for (const i of IMGS) {
		const a = A(`${i}-brute-done`);
		const f = a.findings.find((x) => /무차별 대입/.test(x.title));
		assert.match(f.title, /주소 3곳, 실패 18번/, i);
		// Alpine(10.0)은 PerSourcePenalties 가 네 번째 계정 뒤에 끊는다
		for (const u of i === 'alpine' ? ['admin', 'test', 'oracle', 'root'] : ['admin', 'test', 'oracle', 'root', 'pw', 'ubuntu']) assert.match(f.facts[1], new RegExp(`\\b${u}\\b`), i);
		assert.ok(f.checks.some((c) => /PasswordAuthentication no/.test(c.cmd)));
		// 공격 주소의 없는 계정·비밀번호 틀림은 따로 짚지 않는다
		assert.ok(!a.findings.some((x) => /서버에 없는 계정|비밀번호 틀림/.test(x.title)), i);
		assert.equal(a.ips.filter((s) => s.attacker).length, 3);
		const m = A(`${i}-maxstartups`);
		assert.match(bad(m)[0].title, /MaxStartups 로 끊긴 접속 \d건/);
		const s = A(`${i}-scanner`);
		assert.equal(res(s), 'pp', i);
		assert.deepEqual(bad(s), []);
		assert.match(s.findings[0].title, /SSH 가 아닌 접속·포트 확인 2건/);
	}
	// 9.8+ 는 반복 실패 주소를 sshd 가 직접 끊음, 9.6 은 없음
	for (const i of ['trixie', 'rocky9', 'alpine']) assert.match(A(`${i}-penalty`).findings.map((f) => f.title).join('|'), /PerSourcePenalties 로 끊긴 접속 4건/, i);
	assert.ok(!/PerSourcePenalties/.test(A('u2404-penalty').findings.map((f) => f.title).join('|')));
	assert.ok(A('rocky9-penalty').findings.find((f) => /PerSourcePenalties/.test(f.title)).facts.some((x) => /activating ipv4 penalty of 20 seconds/.test(x)));
});

t('sshd 가 시작하지 못함: 포트 사용 중·호스트 키 없음·설정 오타', () => {
	for (const i of IMGS) {
		const a = A(`${i}-start-fail`);
		assert.equal(a.conns.length, 0);
		const ti = a.findings.map((f) => f.title);
		assert.match(ti[0], /^sshd 가 시작하지 못함: 포트 2223, 2222, 22 를 이미 다른 프로그램이 씀/);
		assert.ok(a.findings[0].causes.some((c) => /ssh\.socket/.test(c)));
		assert.equal(ti[1], 'sshd 가 시작하지 못함: 호스트 키가 없음');
		assert.equal(a.findings[1].checks[0].cmd, 'sudo ssh-keygen -A');
		assert.equal(ti[2], 'sshd 가 시작하지 못함: 설정 파일 오류');
		assert.ok(a.findings[2].facts.some((x) => /Bad configuration option: PasswordAuthentification/.test(x)));
	}
});

t('하루치 로그: 상황마다 따로 본 것과 같은 결과, 성공이 섞여도 접속을 잘못 묶지 않음', () => {
	for (const i of IMGS) {
		const all = A(`${i}-all`);
		const parts = fs.readdirSync(D).filter((f) => f.startsWith(`${i}-`) && !f.endsWith('-all.txt')).sort((x, y) => fs.statSync(D + x).mtimeMs - fs.statSync(D + y).mtimeMs);
		const n = parts.reduce((s, f) => s + A(f.replace(/\.txt$/, '')).conns.length, 0);
		assert.equal(all.conns.length, n, i);
		assert.equal(all.conns.filter((c) => c.result === 'ok').length, i === 'alpine' ? 5 : 6, i);
		for (const re of [/^lax: /, /^bob: /, /^sftp: 로그인 직후 끊김/, /^nosh: /, /키 교환/, /무차별 대입/, /^sshd 가 시작하지 못함: 호스트 키/]) assert.ok(all.findings.some((f) => re.test(f.title)), `${i} ${re}`);
	}
});

t('머리 없는 줄(sshd -D -e·docker logs)과 grep 파일 머리, systemd 실패 줄', () => {
	const raw = read('trixie-bad-home').replace(/^\S+ srv01 sshd-session\[\d+\]: /gm, '');
	const a = L.analyze(raw);
	assert.equal(a.format, 'raw');
	assert.match(bad(a)[0].title, /^lax: 디렉터리 \/home\/lax 의 권한/);
	assert.ok(L.isSshdLog(raw));
	const g = L.analyze(read('rocky9-deny-users').replace(/^/gm, '/var/log/secure:'));
	assert.match(bad(g)[0].title, /^bob: /);
	const u = L.analyze('Dec 20 01:30:06 srv01 systemd[1]: ssh.service: Main process exited, code=exited, status=255/EXCEPTION\nDec 20 01:30:06 srv01 systemd[1]: ssh.service: Failed with result \'exit-code\'.\nDec 20 01:30:06 srv01 systemd[1]: Failed to start ssh.service - OpenBSD Secure Shell server.\n');
	assert.equal(u.findings[0].title, 'systemd: ssh 서비스가 실패함');
	assert.equal(u.findings[0].facts.length, 3);
});

t('가리기: 주소·계정·서버 이름·지문을 일관된 가짜 값으로', () => {
	const text = read('trixie-all');
	const m = L.makeMasker(text);
	const out = m(text);
	for (const s of ['203.0.113.', 'srv01', ' lax ', 'carol', '/home/lax', 'SHA256:FS8J']) assert.ok(!out.includes(s), s);
	assert.ok(!/SHA256:[A-Za-z0-9+/]{43}/.test(out));
	assert.match(out, /sshd-session\[\d+\]: Accepted publickey for user\d+ from 192\.0\.2\.\d+ port \d+ ssh2/);
	assert.ok(out.includes('root'), 'root 는 그대로');
	assert.equal(m('203.0.113.11'), m('203.0.113.11'));
});

t('예시는 정답 자료 그대로', () => {
	const map = { day: 'trixie-all', secure: 'rocky9-all', locked: 'alpine-locked', start: 'u2404-start-fail' };
	for (const s of SSHD_LOG_SAMPLES) assert.equal(s.text, read(map[s.id]), s.id);
});

t('진단 갈래: 서버 시작·로그인 거부·로그인 뒤·공격·정상 순서로 나뉨', () => {
	const g = (f, re) => A(f).findings.find((x) => re.test(x.title)).group;
	for (const i of IMGS) {
		const a = A(`${i}-all`);
		assert.deepEqual([...new Set(a.findings.map((f) => f.group))], ['start', 'session', 'access', 'attack', 'ok'], i);
		assert.equal(g(`${i}-start-fail`, /호스트 키가 없음/), 'start');
		assert.equal(g(`${i}-chroot`, /chroot/), 'session');
		assert.equal(g(`${i}-permitopen`, /PermitOpen/), 'session');
		assert.equal(g(`${i}-bad-home`, /StrictModes/), 'access');
		assert.equal(g(`${i}-kex`, /알고리즘 불일치/), 'access');
		assert.equal(g(`${i}-brute-done`, /무차별 대입/), 'attack');
		assert.equal(g(`${i}-scanner`, /SSH 가 아닌/), 'attack');
		assert.equal(g(`${i}-ok-key`, /로그인 성공/), 'ok');
	}
	assert.deepEqual(L.GROUPS.map((x) => x.id), ['start', 'access', 'session', 'attack', 'ok']);
});

t('한 주소에서 계정 몇 개를 시험해 본 것은 무차별 대입으로 보지 않음', () => {
	// 같은 PC 에서 정상 계정 로그인 + 권한·DenyUsers·없는 계정·알고리즘 실패 (tests/docker 에서 본 순서)
	const text = ['ok-key', 'bad-home', 'deny-users', 'invalid-user', 'kex'].map((f) => read(`alpine-${f}`).replace(/203\.0\.113\.\d+/g, '198.51.100.7')).join('');
	const a = L.analyze(text);
	assert.deepEqual(a.ips.map((s) => [s.ip, s.attacker]), [['198.51.100.7', false]]);
	const ti = a.findings.map((f) => f.title).join(' / ');
	assert.doesNotMatch(ti, /무차별 대입|실패가 많던 주소/);
	for (const re of [/^lax: /, /^bob: /, /admin/, /KexAlgorithms/]) assert.ok(a.findings.some((f) => re.test(f.title)), `${re} ${ti}`);
});

t('머리 없는 출력의 시작 실패도 sshd 로그로 읽음', () => {
	const a = L.analyze('command-line: line 0: Bad configuration option: PerSourcePenalties\n');
	assert.ok(L.isSshdLog('command-line: line 0: Bad configuration option: PerSourcePenalties\n'));
	assert.match(a.findings[0].facts[0], /Bad configuration option: PerSourcePenalties/);
	assert.equal(a.findings[0].title, 'sshd 가 시작하지 못함: 설정 파일 오류');
	assert.ok(L.isSshdLog('sshd: no hostkeys available -- exiting.\n'));
	assert.equal(L.analyze('sshd: no hostkeys available -- exiting.\n').findings[0].title, 'sshd 가 시작하지 못함: 호스트 키가 없음');
});
