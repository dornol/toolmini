import { it } from 'vitest';
// sshlog.ts 단위 테스트. 실제 OpenSSH 8.2·9.6·10.0(alpine)·macOS 클라이언트 출력(../fixtures/ssh, make.sh 로 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from '../../src/lib/sshlog.ts';
import { SAMPLES } from '../../src/lib/sshlog-samples.ts';
const D = new URL('../fixtures/ssh/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(D + f, 'utf8');
const A = (f) => S.analyze(read(f));
const st = (h) => h.stages.map((s) => s.status[0]).join('');
const titles = (a) => a.findings.map((f) => f.title).join(' / ');
const t = (name, fn) => it(name, fn);
const CLIENTS = ['u2004', 'u2404', 'alpine'];

t('모든 출력이 한 번의 실행으로 읽히고 결과가 나옴', () => {
	const files = fs.readdirSync(D).filter((f) => f.endsWith('.txt'));
	assert.ok(files.length >= 60, String(files.length));
	for (const f of files) {
		assert.equal(S.splitRuns(read(f)).length, 1, f);
		const a = A(f);
		assert.ok(a.findings.length >= 1, f);
		assert.ok(['success', 'fail', 'stopped'].includes(a.outcome), f);
	}
});

t('성공: 모든 단계 통과, 인증 방법·종료 코드', () => {
	for (const c of [...CLIENTS.map((x) => `${x}-ok.txt`), ...CLIENTS.map((x) => `${x}-ok-v1.txt`), ...CLIENTS.map((x) => `${x}-new-host.txt`), 'mac-ok.txt']) {
		const a = A(c);
		assert.equal(a.outcome, 'success', c);
		assert.equal(st(a.hops[0]), 'ooooooo', c);
		assert.equal(a.hops[0].authenticatedWith, 'publickey', c);
		assert.equal(a.hops[0].exitStatus, 0, c);
		assert.match(titles(a), /접속 성공/, c);
	}
	const a = A('u2404-ok.txt');
	assert.equal(a.hops[0].host, 'ssh.example.test');
	assert.equal(a.hops[0].user, 'app');
	assert.equal(a.hops[0].remoteVersion, 'OpenSSH_10.0');
	assert.equal(a.hops[0].hostKey.known, 'match');
	assert.equal(a.verbose, 3);
	assert.equal(a.command.target, 'ssh.example.test');
	assert.deepEqual(a.command.identities, ['/root/.ssh/good']);
	for (const c of CLIENTS) assert.equal(A(`${c}-new-host.txt`).hops[0].hostKey.known, 'added', c);
});

t('이름 풀기·TCP 실패: DNS·거부·시간 초과는 앞 단계에서 멈추고 인증 문제가 아니라고 말함', () => {
	for (const c of [...CLIENTS, 'mac']) {
		assert.equal(st(A(`${c}-dns.txt`).hops[0]), 'fuuuuuu', c);
		const r = A(`${c}-refused.txt`);
		assert.equal(st(r.hops[0]), 'ofuuuuu', c);
		assert.equal(r.hops[0].fail.kind, 'refused', c);
		const to = A(`${c}-timeout.txt`);
		assert.equal(to.hops[0].fail.kind, 'timeout', c);
		assert.match(to.findings[0].facts[0], /키·비밀번호 문제는 아닙니다/);
	}
});

t('응답을 기다리던 중 복사한 로그: TCP 연결 단계에서 "로그 끝남"', () => {
	const cut = read('u2404-timeout.txt').split('\n');
	const text = cut.slice(0, cut.findIndex((l) => l.includes('set_sock_tos')) + 1).join('\n');
	const a = S.analyze(text);
	assert.equal(a.outcome, 'stopped');
	assert.deepEqual(a.where, { hop: 0, stage: 'connect' });
	assert.equal(st(a.hops[0]), 'osuuuuu');
	assert.match(a.findings[0].title, /TCP 연결 응답을 기다리던 중 로그가 끝남/);
	assert.ok(a.findings[0].causes.some((c) => /DROP/.test(c)));
	// 예시와 같음
	assert.equal(SAMPLES.find((s) => s.id === 'STOPPED').text, text.replace(/\r/g, ''));
	// 버전 교환 중에 끝난 로그
	const ok = read('u2404-ok.txt').split('\n');
	const b = S.analyze(ok.slice(0, ok.findIndex((l) => l.includes('Connection established')) + 1).join('\n'));
	assert.deepEqual(b.where, { hop: 0, stage: 'banner' });
});

t('배너 전 끊김: 일반 차단과 PerSourcePenalties(Not allowed at this time) 구분', () => {
	for (const c of CLIENTS) {
		const a = A(`${c}-closed.txt`);
		assert.equal(st(a.hops[0]), 'oofuuuu', c);
		assert.equal(a.hops[0].fail.kind, 'banner-closed', c);
	}
	const p = A('u2404-penalty.txt');
	assert.equal(p.hops[0].fail.kind, 'banner-penalty');
	assert.match(titles(p), /잠시 막음/);
});

t('알고리즘 불일치: 서버 제안 목록과 클라이언트 제안(-vv 이상)', () => {
	for (const c of CLIENTS) {
		const k = A(`${c}-kex-mismatch.txt`);
		assert.equal(st(k.hops[0]), 'ooofuuu', c);
		assert.equal(k.hops[0].noMatch.what, 'key exchange method');
		assert.ok(k.hops[0].noMatch.theirOffer.includes('curve25519-sha256'), c);
		assert.deepEqual(k.hops[0].proposals.client['KEX algorithms'].filter((x) => !x.startsWith('ext-info') && !x.startsWith('kex-strict')), ['diffie-hellman-group1-sha1'], c);
		const h = A(`${c}-hostkey-type.txt`);
		assert.equal(h.hops[0].noMatch.what, 'host key type');
		assert.deepEqual(h.hops[0].noMatch.theirOffer, ['rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa']);
		assert.match(h.findings[0].checks[0].cmd, /HostKeyAlgorithms=\+rsa-sha2-512/);
	}
});

t('호스트 키: 바뀜(옛 키 위치)·모름(엄격 확인)', () => {
	for (const c of CLIENTS) {
		const a = A(`${c}-hostkey-changed.txt`);
		assert.equal(st(a.hops[0]), 'oooofuu', c);
		assert.equal(a.hops[0].fail.kind, 'hostkey-changed', c);
		assert.match(a.hops[0].hostKey.offending, /known_hosts:1$/, c);
		assert.ok(a.findings[0].causes.some((x) => /중간자/.test(x)));
		const u = A(`${c}-hostkey-unknown.txt`);
		assert.equal(u.hops[0].fail.kind, 'hostkey-unknown', c);
	}
});

t('인증: 거부된 키·권한 오류·RSA SHA-1·시도 횟수 초과를 사실로 나눠 적음', () => {
	for (const c of CLIENTS) {
		const d = A(`${c}-denied.txt`);
		assert.equal(st(d.hops[0]), 'ooooofu', c);
		assert.deepEqual(d.hops[0].keys.filter((k) => k.result === 'rejected').map((k) => k.path), ['/root/.ssh/other1'], c);
		assert.ok(d.findings[0].facts.some((x) => /공개 키 1개.*other1.*거부/.test(x)), c);
		assert.ok(d.findings[0].causes.some((x) => /authorized_keys/.test(x)));

		const p = A(`${c}-badperm.txt`);
		assert.equal(p.hops[0].keys.find((k) => k.path === '/root/.ssh/good').result, 'load-error', c);
		assert.ok(p.findings[0].causes.some((x) => /chmod 600/.test(x)), c);

		const m = A(`${c}-too-many.txt`);
		assert.equal(m.hops[0].fail.kind, 'auth-too-many', c);
		assert.ok(m.findings[0].causes.some((x) => /IdentitiesOnly/.test(x)));
	}
	// RSA SHA-1: 8.2 는 ssh-rsa 로 성공(경고), 9.6·10.0 은 건너뛰고 실패
	const old = A('u2004-rsa-sha1.txt');
	assert.equal(old.outcome, 'success');
	assert.match(titles(old), /SHA-1\(ssh-rsa\)/);
	for (const c of ['u2404', 'alpine']) {
		const a = A(`${c}-rsa-sha1.txt`);
		assert.equal(a.hops[0].keys.find((k) => k.path === '/root/.ssh/rsa').result, 'skipped', c);
		assert.ok(a.findings[0].causes.some((x) => /PubkeyAcceptedAlgorithms=\+ssh-rsa/.test(x)), c);
	}
	// -v 없이: 인증 실패, 앞 단계는 추정 통과
	for (const c of CLIENTS) {
		const q = A(`${c}-denied-quiet.txt`);
		assert.equal(q.hops[0].fail.kind, 'auth-denied', c);
		assert.equal(q.hops[0].host, 'ssh.example.test', c);
		assert.ok(q.hops[0].stages[1].inferred, c);
		assert.ok(q.findings[0].facts.some((x) => /-v 없이/.test(x)), c);
	}
});

t('점프 호스트: 두 ssh 출력을 hop 으로 나누고 원인을 점프 호스트에 둠', () => {
	for (const c of CLIENTS) {
		const ok = A(`${c}-jump-ok.txt`);
		assert.equal(ok.hops.length, 2, c);
		assert.equal(ok.outcome, 'success', c);
		assert.equal(ok.hops[1].host, 'ssh.example.test', c);
		assert.equal(ok.hops[0].host, 'strict.example.test', c);
		assert.equal(st(ok.hops[0]), 'ooooooo', c);
		assert.equal(st(ok.hops[1]), 'ooooooo', c);
		assert.equal(ok.hops[0].stages[1].summary, '점프 호스트를 거쳐 연결');

		// -J 에 -i 가 넘어가지 않아 점프 호스트 인증 실패
		const j = A(`${c}-jump.txt`);
		assert.deepEqual(j.where, { hop: 1, stage: 'auth' }, c);
		assert.equal(j.hops[1].keys.filter((k) => k.result === 'rejected' || k.result === 'accepted').length, 0, c);
		assert.ok(j.findings[0].causes[0].startsWith('-J 는 -i'), c);
		assert.match(titles(j), /목적지: 점프 호스트가 실패해서 연결이 닫힘/);

		// 점프 호스트의 TCP 포워딩 꺼짐
		const f = A(`${c}-jump-fwd-denied.txt`);
		assert.deepEqual(f.where, { hop: 1, stage: 'session' }, c);
		assert.ok(f.findings[0].causes[0].includes('AllowTcpForwarding'), c);
	}
});

t('여러 번 실행한 출력은 실행마다 나눔, 명령 줄 읽기', () => {
	const two = read('u2404-refused.txt') + '\n' + read('u2404-ok.txt');
	const runs = S.splitRuns(two);
	assert.equal(runs.length, 2);
	assert.equal(S.analyze(runs[0]).hops[0].fail.kind, 'refused');
	assert.equal(S.analyze(runs[1]).outcome, 'success');
	// 프롬프트 줄이 없어도 버전 머리줄로 나눔 (점프 호스트 머리줄은 나누지 않음)
	const noPrompt = [read('u2404-dns.txt'), read('u2404-jump-ok.txt')].map((x) => x.split('\n').slice(1).join('\n')).join('\n');
	assert.equal(S.splitRuns(noPrompt).length, 2);
	const c = S.parseCommand('ssh -vvv -p 2222 -i ~/.ssh/k -o "BatchMode yes" -J jump@bastion deploy@web.example.com uptime');
	assert.equal(c.verbose, 3);
	assert.equal(c.port, 2222);
	assert.equal(c.user, 'deploy');
	assert.equal(c.target, 'web.example.com');
	assert.equal(c.jump, 'jump@bastion');
	assert.equal(c.options.batchmode, 'yes');
});

t('가리기: 호스트·IP·계정·지문을 일관된 가짜 값으로, ssh 출력이 아닌 글은 그대로', () => {
	const text = read('u2404-denied.txt');
	const m = S.makeMasker(text);
	const out = m(text);
	for (const s of ['ssh.example.test', '172.19.0.2', "as 'app'", 'app@ssh']) assert.ok(!out.includes(s), s);
	assert.ok(!/SHA256:[A-Za-z0-9+/]{43}/.test(out));
	assert.match(out, /Connecting to host1\.example \[192\.0\.2\.1\] port 22\./);
	assert.match(out, /user1@host1\.example: Permission denied/);
	// 알고리즘 이름·경로 같은 일반 단어는 건드리지 않음
	assert.ok(out.includes('curve25519-sha256') && out.includes('/root/.ssh/other1'));
	assert.ok(out.includes('debug1: kex: algorithm: sntrup761x25519-sha512@openssh.com') && out.includes('chacha20-poly1305@openssh.com MAC'));
	assert.ok(!/user\d+@host\d+\.example \w/.test(out.split('\n').filter((l) => /kex:/.test(l)).join('\n')));
	// 홈 경로의 사용자 이름
	assert.equal(S.makeMasker('debug1: identity file /home/alice/.ssh/id_rsa type -1')('/home/alice/.ssh/id_rsa'), '/home/user1/.ssh/id_rsa');
	const plain = S.analyze('hello world');
	assert.equal(plain.lines.some((l) => l.key), false);
});

// ── 터널: tests/fixtures/ssh/make-tunnel.sh 가 실제로 -L·-R·-D 를 열고 curl 로 지나가 본 출력 ──
const TUN = (f) => A(`tunnel/${f}.txt`);
const fwdOf = (a) => a.forwards.map((f) => `${f.kind}${f.port}:${f.status}:${f.uses.filter((u) => u.ok).length}/${f.uses.length}`).join(' ');
const err = (a) => a.findings.filter((f) => f.level === 'error' || f.level === 'warning');

t('터널: 열기·지나간 연결을 읽고, 성공한 터널은 짚지 않음', () => {
	for (const c of ['alpine', 'u2404']) {
		assert.equal(fwdOf(TUN(`${c}-L-ok`)), 'L18080:ok:1/1', c);
		assert.equal(fwdOf(TUN(`${c}-D-ok`)), 'D1080:ok:1/1', c);
		assert.equal(TUN(`${c}-D-ok`).forwards[0].uses[0].dest, 'web.example.test:80');
		// -R: localhost 가 ::1 로 먼저 풀려 한 번 실패해도 127.0.0.1 로 이어지면 성공
		assert.equal(fwdOf(TUN(`${c}-R-ok`)), 'R18090:ok:1/1', c);
		for (const f of ['L-ok', 'D-ok', 'R-ok']) {
			const a = TUN(`${c}-${f}`);
			assert.equal(a.outcome, 'success', `${c}-${f}`);
			assert.deepEqual(err(a), [], `${c}-${f}`);
		}
	}
});

t('터널: 연결마다 실패는 세션을 실패로 보지 않고 원인별로 짚음 (거부·이름·포워딩 꺼짐·PermitOpen)', () => {
	for (const c of ['alpine', 'u2404']) {
		const one = (f) => {
			const a = TUN(`${c}-${f}`);
			assert.equal(a.outcome, 'success', `${c}-${f}`);
			assert.equal(a.hops[0].stages[6].status, 'ok', `${c}-${f}`);
			const e = err(a);
			assert.equal(e.length, 1, `${c}-${f}: ${titles(a)}`);
			return e[0];
		};
		let f = one('L-refused');
		assert.match(f.title, /ssh\.example\.test 가 web\.example\.test:81 에 접속했지만 거부됨/);
		assert.deepEqual(f.checks.map((x) => x.cmd), ['nc -vz -w 5 web.example.test 81']);
		assert.match(one('L-refused-v1').title, /접속했지만 거부됨/);
		f = one('L-nxdomain');
		assert.match(f.title, /목적지 이름 db\.internal\.invalid 를 풀지 못함/);
		assert.match(f.causes[0], /내 PC 가 아니라 ssh\.example\.test 가 풉니다/);
		for (const x of ['L-prohibited', 'L-permitopen', 'D-prohibited']) {
			f = one(x);
			assert.match(f.title, /서버가 포워딩을 거부 \(administratively prohibited\)/, x);
			assert.equal(f.tab, 'sshd');
			// sshd 가 알려 준 key options 에 port-forwarding 이 있어 키 옵션은 원인에서 뺌
			assert.ok(f.facts.some((y) => /키 옵션 때문은 아닙니다/.test(y)), x);
			assert.ok(!f.causes.some((y) => /authorized_keys/.test(y)), x);
			assert.match(f.checks[0].cmd, /sshd -T -C user=app/);
		}
		assert.match(one('L-permitopen').causes.join('|'), /PermitOpen 에 web\.example\.test:80 가 없음/);
		f = one('R-refused');
		assert.match(f.title, /-R 18091: 서버로 들어온 연결을 내 PC 의 localhost:3001 로 잇지 못함 \(1건\)/);
		assert.match(f.facts[0], /Connection refused/);
	}
});

t('터널: 포트를 못 엶 — 내 PC 포트 사용 중(일부 주소만·모두)·1024 미만, 서버의 -R 거부·사용 중, ExitOnForwardFailure', () => {
	for (const c of ['alpine', 'u2404']) {
		let a = TUN(`${c}-L-inuse`);
		assert.equal(fwdOf(a), 'L3000:partial:0/0');
		assert.match(err(a)[0].title, /127\.0\.0\.1 주소는 이미 사용 중이라 ::1 에서만 열림/);
		assert.equal(err(a)[0].level, 'warning');
		// 한 주소라도 열리면 ExitOnForwardFailure 여도 끝나지 않는다
		a = TUN(`${c}-L-inuse-exit`);
		assert.equal(a.outcome, 'success');
		assert.match(err(a)[0].facts.join('|'), /ExitOnForwardFailure=yes 여도 끝나지 않음/);
		a = TUN(`${c}-L-inuse-all`);
		assert.equal(fwdOf(a), 'L3002:fail:0/0');
		assert.match(err(a)[0].title, /내 PC 의 3002번을 열지 못함 \(이미 사용 중\)/);
		assert.match(err(a)[0].facts.join('|'), /ssh 는 접속을 유지하지만 이 터널은 없습니다/);
		a = TUN(`${c}-L-inuse-all-exit`);
		assert.equal(a.outcome, 'fail');
		assert.deepEqual(a.where, { hop: 0, stage: 'session' });
		assert.match(err(a)[0].facts.join('|'), /ExitOnForwardFailure=yes 라 ssh 가 끝났습니다/);
		a = TUN(`${c}-L-privileged`);
		assert.match(err(a)[0].title, /내 PC 의 80번을 열 권한이 없음/);
		assert.match(err(a)[0].checks[0].cmd, /-L 10080:web\.example\.test:80/);
		a = TUN(`${c}-R-prohibited`);
		assert.equal(a.forwards[0].serverReason, 'Server has disabled port forwarding.');
		assert.match(err(a)[0].causes[0], /AllowTcpForwarding no 또는 local/);
		assert.equal(err(a)[0].tab, 'sshd');
		a = TUN(`${c}-R-permitlisten`);
		assert.equal(a.outcome, 'fail');
		assert.match(err(a)[0].causes[0], /PermitListen 에 18094번이 없음/);
		a = TUN(`${c}-R-inuse`);
		assert.equal(a.outcome, 'success');
		assert.match(err(a)[0].causes[0], /이미 다른 프로그램이 씀/);
		assert.equal(TUN(`${c}-R-inuse-exit`).outcome, 'fail');
	}
});

t('터널: -f 만 있고 -N 없음은 시작 전 사용법 오류', () => {
	for (const c of ['alpine', 'u2404']) {
		const a = TUN(`${c}-f-no-N`);
		assert.equal(a.outcome, 'fail');
		assert.equal(a.findings.length, 1);
		assert.match(a.findings[0].title, /-f 에는 -N 이나 원격 명령이 필요/);
		assert.equal(a.findings[0].checks[0].cmd, 'ssh -v -f -N -L 18080:web.example.test:80 app@ssh.example.test');
	}
});

t('터널: 모든 출력이 읽히고, 명령의 포워딩은 -v 가 없어도 자리가 생김', () => {
	const files = fs.readdirSync(D + 'tunnel');
	assert.equal(files.length, 40);
	for (const f of files) assert.ok(TUN(f.replace(/\.txt$/, '')).forwards.length >= 1, f);
	const quiet = S.analyze('$ ssh -N -L 3002:web.example.test:80 app@ssh.example.test\nbind [::1]:3002: Address already in use\nbind [127.0.0.1]:3002: Address already in use\nCould not request local forwarding.\n');
	assert.equal(fwdOf(quiet), 'L3002:fail:0/0');
	assert.equal(quiet.forwards[0].dest, 'web.example.test:80');
});
