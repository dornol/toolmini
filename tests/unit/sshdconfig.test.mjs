import { it } from 'vitest';
// sshdconfig.ts 단위 테스트. 정답표는 tests/fixtures/sshd/make.sh 가 실제 sshd(OpenSSH 10.0 Debian·Alpine, 9.6 Ubuntu)로 만든 것:
// paste.txt(붙여 넣는 head 출력), t-*.txt(sshd -t), T-<이미지>-<계정>@<주소>.txt(sshd -T -C)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as D from '../../src/lib/sshdconfig.ts';
const F = new URL('../fixtures/sshd/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(F + f, 'utf8');
const GROUPS = { alice: ['alice', 'ops'], deploy: ['deploy', 'ops'], sam: ['sam', 'sftponly'], bob: ['bob'], root: ['root'] };
const conn = (c) => ({ user: c.split('@')[0], groups: GROUPS[c.split('@')[0]], addr: c.split('@')[1], host: 'client.example.test' });
const T = (f) => {
	const m = new Map();
	for (const l of read(f).split('\n')) {
		const i = l.indexOf(' ');
		if (i < 0) continue;
		const k = l.slice(0, i);
		m.set(k, m.has(k) ? m.get(k) + ' ' + l.slice(i + 1) : l.slice(i + 1));
	}
	return m;
};
const flatOf = (name) => D.flatten(D.splitFiles(read(`${name}/paste.txt`)));
// sshd -T 와 맞춰 볼 옵션 (기본값 표에 있는 것 + 설정에 나온 것)
const KEYS = ['port', 'permitrootlogin', 'passwordauthentication', 'kbdinteractiveauthentication', 'pubkeyauthentication', 'permitemptypasswords', 'usepam', 'maxauthtries', 'clientaliveinterval', 'allowtcpforwarding', 'gatewayports', 'permitopen', 'x11forwarding', 'permittty', 'forcecommand', 'chrootdirectory', 'banner', 'allowgroups', 'strictmodes', 'usedns', 'authorizedkeysfile', 'allowagentforwarding', 'permittunnel', 'disableforwarding'];

it('붙여 넣은 head 출력을 파일로 나누고 Include 를 그 자리에 펼침', () => {
	const files = D.splitFiles(read('match/paste.txt'));
	assert.deepEqual(files.map((f) => f.path), ['/etc/ssh/sshd_config', '/etc/ssh/sshd_config.d/10-forwarding.conf', '/etc/ssh/sshd_config.d/20-banner.conf']);
	assert.equal(files[0].text, read('match/etc/ssh/sshd_config').replace(/\n$/, ''));
	const flat = D.flatten(files);
	assert.deepEqual(flat.entries.slice(0, 2).map((e) => `${D.short(e.file)}:${e.n} ${e.key}`), ['sshd_config.d/10-forwarding.conf:1 GatewayPorts', 'sshd_config.d/10-forwarding.conf:3 AllowTcpForwarding']);
	assert.deepEqual(flat.unused, []);
	// grep -Hn 출력도 같은 파일로
	const grep = files.flatMap((f) => f.text.split('\n').map((l, i) => `${f.path}:${i + 1}:${l}`)).join('\n');
	assert.deepEqual(D.splitFiles(grep).map((f) => f.text), files.map((f) => f.text));
	// 표시 없는 글은 본문 하나
	assert.deepEqual(D.splitFiles('PermitRootLogin no\n').map((f) => f.path), ['/etc/ssh/sshd_config']);
});

it('sshd -T 와 같은 값: Include 가 본문을 이김, Match 덮어쓰기, Include 안의 Match 는 그 파일에서 끝남, 쌓이는 옵션', () => {
	const cases = [];
	for (const name of ['cloudinit', 'match', 'weak', 'alpine']) for (const f of fs.readdirSync(F + name).filter((x) => /^T-/.test(x))) cases.push([name, f]);
	assert.ok(cases.length >= 20, String(cases.length));
	for (const [name, f] of cases) {
		const want = T(`${name}/${f}`);
		const c = /^T-\w+-(.+)\.txt$/.exec(f)[1];
		const r = D.resolve(flatOf(name), conn(c));
		for (const k of KEYS) {
			if (!want.has(k)) continue;
			const got = D.effective(r, k);
			// 기본값 표가 배포판 기본값과 다른 것(usepam 등)은 설정에 있을 때만 비교
			if (got === undefined) continue;
			if (!r.values.has(k) && /^(usepam|x11forwarding|kbdinteractiveauthentication)$/.test(k)) continue;
			assert.equal(D.normalize(k, got), want.get(k), `${name}/${f} ${k}`);
		}
	}
});

it('무시된 줄: cloud-init 조각이 본문의 PasswordAuthentication no 를 이김', () => {
	const flat = flatOf('cloudinit');
	const r = D.resolve(flat, conn('bob@203.0.113.7'));
	const pw = r.values.get('passwordauthentication');
	assert.equal(pw.values[0], 'yes');
	assert.equal(D.short(pw.from[0].file), 'sshd_config.d/50-cloud-init.conf');
	assert.ok(r.ignored.some((x) => x.entry.keyLc === 'passwordauthentication' && x.entry.file === D.MAIN));
	const l = D.lint(flat, conn('bob@203.0.113.7'));
	const shadow = l.find((x) => /PasswordAuthentication no 는 무시됨/.test(x.title));
	assert.ok(shadow, l.map((x) => x.title).join('|'));
	assert.match(shadow.detail, /50-cloud-init\.conf 1번 줄/);
	assert.ok(l.some((x) => /비밀번호 로그인 켜짐/.test(x.title)));
});

it('sshd -t 가 거부하는 설정: 오타, Match 안에서 못 쓰는 옵션 (같은 줄 번호)', () => {
	const flat = flatOf('broken');
	const errs = D.lint(flat, conn('bob@203.0.113.7')).filter((x) => x.level === 'error');
	const want = read('broken/t-trixie.txt').trim().split('\n').map((l) => +/line (\d+)/.exec(l)[1]);
	assert.deepEqual(errs.map((e) => e.n).sort(), want.sort());
	assert.match(errs.find((e) => e.n === 1).title, /모르는 옵션 PermitRootLogn/);
	assert.match(errs.find((e) => e.n === 1).detail, /PermitRootLogin\?/);
	assert.match(errs.find((e) => e.n === 8).title, /Port 는 Match 블록 안에서 못 씀/);
	// 통과하는 설정은 오류 없음
	for (const name of ['cloudinit', 'match', 'weak', 'alpine']) assert.deepEqual(D.lint(flatOf(name), conn('bob@203.0.113.7')).filter((x) => x.level === 'error' && !/PermitEmptyPasswords/.test(x.title)), [], name);
});

it('점검: 약한 설정·PAM 으로 남은 비밀번호·Match 아래 덧붙인 줄·Alpine 포워딩 꺼짐', () => {
	const weak = D.lint(flatOf('weak'), conn('root@203.0.113.7')).map((x) => `${x.level}:${x.title}`).join('|');
	for (const re of [/warning:PermitRootLogin yes/, /error:PermitEmptyPasswords yes/, /warning:PasswordAuthentication no 인데 비밀번호 로그인이 여전히 됨/, /warning:StrictModes no/, /warning:MaxAuthTries 20/, /Ciphers 에 약한 알고리즘/, /MACs 에 약한 알고리즘/, /KexAlgorithms 에 약한 알고리즘/, /HostKeyAlgorithms 에 약한 알고리즘/, /UsePrivilegeSeparation: 없어졌거나/, /Protocol: 없어졌거나/, /info:UseDNS yes/])
		assert.match(weak, re);
	// sshd -t 가 Deprecated 라고 한 줄
	assert.match(read('weak/t-trixie.txt'), /line 2: Deprecated option UsePrivilegeSeparation/);
	const m = D.lint(flatOf('match'), conn('bob@192.168.5.5'));
	const stray = m.find((x) => /들여쓰기 없는 줄/.test(x.title));
	assert.ok(stray);
	assert.match(stray.detail, /MaxAuthTries/);
	assert.ok(m.some((x) => /AllowGroups 로 제한됨 — bob@192\.168\.5\.5 거부/.test(x.title)));
	assert.ok(D.lint(flatOf('match'), conn('deploy@10.1.2.3')).some((x) => /AllowGroups 로 제한됨 — deploy@10\.1\.2\.3 허용/.test(x.title)));
	assert.ok(D.lint(flatOf('match'), conn('sam@203.0.113.7')).some((x) => /ChrootDirectory/.test(x.title)));
	assert.ok(D.lint(flatOf('alpine'), conn('bob@203.0.113.7')).some((x) => /TCP 포워딩 꺼짐/.test(x.title)));
});

it('sshd -T 출력을 붙여 넣어도 읽음', () => {
	const t = read('weak/T-trixie-root@203.0.113.7.txt');
	assert.ok(D.isDump(t));
	const flat = D.flatten(D.splitFiles(t));
	assert.ok(flat.dump);
	const l = D.lint(flat, conn('root@203.0.113.7')).map((x) => x.title).join('|');
	assert.match(l, /PermitRootLogin yes/);
	assert.doesNotMatch(l, /모르는 옵션/);
	assert.ok(!D.isDump(read('match/paste.txt')));
});

it('강화 조각: 만든 설정을 읽으면 오류 없이 의도한 값', () => {
	const base = D.HARDEN_DEFAULTS;
	const combos = [base, { ...base, password: 'lan', sftpGroup: 'sftponly', allowGroups: 'ops', port: 2222, tcpForwarding: 'yes', gatewayPorts: 'clientspecified' }, { ...base, rootLogin: 'keep', password: 'keep', crypto: false, clientAlive: 0, maxAuthTries: 0 }];
	for (const o of combos) {
		const conf = D.buildHardening(o);
		// Ubuntu 기본 본문 + cloud-init 조각과 함께 넣어도 이 조각이 이긴다
		const files = [
			{ path: D.MAIN, text: read('cloudinit/etc/ssh/sshd_config') },
			{ path: '/etc/ssh/sshd_config.d/50-cloud-init.conf', text: 'PasswordAuthentication yes\n' },
			{ path: `/etc/ssh/sshd_config.d/${o.fileName}`, text: conf }
		];
		const flat = D.flatten(files);
		const c = { user: 'deploy', groups: ['deploy', 'ops'], addr: '203.0.113.10' };
		assert.deepEqual(D.lint(flat, c).filter((x) => x.level === 'error'), [], conf);
		const r = D.resolve(flat, c);
		if (o.password !== 'keep') assert.equal(D.effective(r, 'passwordauthentication'), 'no', conf);
		if (o.rootLogin === 'no') assert.equal(D.effective(D.resolve(flat, { ...c, user: 'root' }), 'permitrootlogin'), 'no');
		if (o.password === 'lan') assert.equal(D.effective(D.resolve(flat, { ...c, addr: '192.168.1.5' }), 'passwordauthentication'), 'yes');
		if (o.sftpGroup) assert.equal(D.effective(D.resolve(flat, { user: 'sam', groups: ['sftponly'], addr: '203.0.113.10' }), 'forcecommand'), 'internal-sftp');
		// 조각 안의 Match 가 본문으로 새지 않음: 본문 뒤쪽 X11Forwarding yes 는 cloud-init 조각 뒤라… 조각의 X11Forwarding no 가 이김
		assert.equal(D.effective(r, 'x11forwarding'), 'no');
		const steps = D.applySteps(o, 'debian', conf);
		assert.ok(steps.some((s) => s.cmd === 'sudo sshd -t'));
		assert.ok(steps.find((s) => /조각 파일 넣기/.test(s.title)).cmd.includes(conf));
	}
	assert.match(D.applySteps({ ...base, port: 2222 }, 'debian', '').map((s) => s.cmd).join('\n'), /restart ssh\.socket/);
	assert.match(D.applySteps({ ...base, port: 2222 }, 'rhel', '').map((s) => s.cmd).join('\n'), /semanage port -a -t ssh_port_t -p tcp 2222/);
});
