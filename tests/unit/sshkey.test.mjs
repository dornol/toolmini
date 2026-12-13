import { it } from 'vitest';
// sshkey.ts·sshconfig.ts 단위 테스트. 정답표는 tests/fixtures/sshkey/make.sh 가 Docker 의 OpenSSH 10 으로 만든 것:
// keys/fingerprints.txt(ssh-keygen -l), known_hosts-lookup.txt(ssh-keygen -F), config/G-*.txt(ssh -G).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as K from '../../src/lib/sshkey.ts';
import * as C from '../../src/lib/sshconfig.ts';
const F = new URL('../fixtures/sshkey/', import.meta.url).pathname;
const read = (f) => fs.readFileSync(F + f, 'utf8');
const truth = Object.fromEntries(
	read('keys/fingerprints.txt')
		.split('\n')
		.filter((l) => /\tSHA256:|\t\d+ SHA256:/.test(l))
		.map((l) => {
			const [f, lf, md5] = l.split('\t');
			const [bits, sha] = lf.split(' ');
			return [f.replace(/\.pub$/, ''), { bits: +bits, sha, md5 }];
		})
);

it('공개키 지문이 ssh-keygen -l 과 같음 (SHA256·MD5·비트)', () => {
	assert.ok(Object.keys(truth).length >= 14);
	for (const [name, t] of Object.entries(truth)) {
		const k = K.parsePubLine(read(`keys/${name}.pub`));
		assert.deepEqual([k.sha256, k.md5, k.bits], [t.sha, t.md5, t.bits], name);
	}
	// RFC4716(ssh-keygen -e, PuTTY 공개키)도 같은 지문
	assert.equal(K.parseRfc4716(read('keys/rsa2048-rfc4716.pub')).sha256, truth.rsa2048.sha);
	assert.equal(K.parseRfc4716(read('keys/ed25519-putty.pub')).sha256, truth.ed25519.sha);
	assert.match(K.toOpenSshLine(K.parseRfc4716(read('keys/ed25519-putty.pub'))), /^ssh-ed25519 AAAA\S+ test@example\.test-ed25519$/);
});

it('개인키 형식·암호 여부와 공개키 지문', () => {
	const cases = {
		ed25519: ['openssh', false],
		'ed25519-enc': ['openssh', true],
		rsa2048: ['openssh', false],
		'rsa-enc': ['openssh', true],
		ecdsa521: ['openssh', false],
		'rsa-pem': ['pkcs1-rsa', false],
		'rsa-pkcs8': ['pkcs8', false],
		'ecdsa-pem': ['sec1-ec', false],
		'ed25519-pkcs8': ['openssh', false] // ssh-keygen 은 Ed25519 에 -m PKCS8 을 무시한다
	};
	for (const [name, [fmt, encd]] of Object.entries(cases)) {
		const r = K.analyzePrivate(read('keys/' + name));
		assert.deepEqual([r.format, r.encrypted, r.pub?.sha256], [fmt, encd, truth[name].sha], name);
	}
	const enc = K.analyzePrivate(read('keys/ed25519-enc'));
	assert.deepEqual([enc.cipher, enc.kdf, enc.rounds], ['aes256-ctr', 'bcrypt', 24]);
	assert.equal(K.analyzePrivate(read('keys/ed25519')).comment, 'test@example.test-ed25519');
	const pemEnc = K.analyzePrivate(read('keys/rsa-pem-enc'));
	assert.deepEqual([pemEnc.format, pemEnc.encrypted, pemEnc.cipher, pemEnc.pub], ['pkcs1-rsa', true, 'AES-128-CBC', undefined]);
});

it('PuTTY .ppk: 형식·암호·지문과 변환 안내', () => {
	const v3 = K.analyzePrivate(read('keys/ed25519-v3.ppk'));
	assert.deepEqual([v3.format, v3.formatLabel, v3.encrypted, v3.pub.sha256], ['putty', 'PuTTY .ppk (버전 3)', false, truth.ed25519.sha]);
	assert.ok(v3.problems.some((p) => /puttygen key\.ppk -O private-openssh/.test(p.fix ?? '')));
	const enc = K.analyzePrivate(read('keys/ed25519-enc-v3.ppk'));
	assert.deepEqual([enc.encrypted, enc.cipher, enc.kdf], [true, 'aes256-cbc', 'Argon2id']);
	assert.equal(K.analyzePrivate(read('keys/rsa2048-v2.ppk')).pub.sha256, truth.rsa2048.sha);
});

it('붙여 넣기 문제: CRLF·끝 줄바꿈·한 줄로 붙음·잘림·공개키를 넣음·짝 안 맞음', () => {
	const key = read('keys/ed25519');
	const titles = (t) => K.analyzePrivate(t).problems.map((p) => p.title).join('|');
	assert.match(titles(key.replace(/\n/g, '\r\n')), /CRLF/);
	assert.match(titles(key.trimEnd()), /마지막 줄바꿈이 없음/);
	assert.match(titles(key.trim().replace(/\n/g, ' ')), /한 줄로 붙어 있음/);
	assert.match(titles(key.split('\n').slice(0, 3).join('\n')), /END 줄이 없음/);
	assert.match(titles(read('keys/ed25519.pub')), /개인키 자리에 공개키/);
	const ok = K.analyzePrivate(key + read('keys/ed25519.pub'));
	assert.equal(ok.pair.match, true);
	const bad = K.analyzePrivate(key + read('keys/rsa2048.pub'));
	assert.equal(bad.pair.match, false);
	assert.match(titles(key + read('keys/rsa2048.pub')), /짝이 안 맞음/);
	assert.equal(K.analyzePrivate(key).problems.length, 0);
});

it('authorized_keys: 옵션·중복·약한 키·깨진 줄', () => {
	const l = K.parseAuthorizedKeys(read('authorized_keys'));
	assert.equal(l.length, 7);
	assert.deepEqual(l[1].options.map((o) => o.name), ['from', 'no-port-forwarding', 'no-agent-forwarding']);
	assert.equal(l[1].options[0].value, '203.0.113.0/24,!203.0.113.9');
	assert.equal(l[2].options[0].value, '/usr/local/bin/backup-only');
	assert.match(l[3].options[2].note, /2027-12-31/);
	assert.equal(l[4].key.weak.level, 'warning');
	assert.equal(l[5].dupOf, l[0].n);
	assert.match(l[6].error, /base64/);
});

it('known_hosts: 해시 줄을 호스트 이름으로 찾음 (ssh-keygen -F 와 같음)', () => {
	const kh = K.parseKnownHosts(read('known_hosts-hashed'));
	const want = read('known_hosts-lookup.txt').split('\n').find((l) => l.startsWith('|1|'));
	const got = K.lookupKnownHost(kh, 'git.example.test');
	assert.deepEqual(got.map((k) => k.raw), [want]);
	assert.equal(K.lookupKnownHost(kh, 'bastion.example.test', 2222)[0].key.label, 'ECDSA P-256');
	assert.equal(K.lookupKnownHost(kh, 'bastion.example.test').length, 0);
	assert.equal(K.lookupKnownHost(kh, 'web.corp.example.test')[0].marker, '@cert-authority');
});

it('붙여 넣은 글 종류', () => {
	assert.equal(K.sniff(read('keys/ed25519')), 'private');
	assert.equal(K.sniff(read('keys/ed25519-v3.ppk')), 'private');
	assert.equal(K.sniff(read('keys/ed25519.pub')), 'public');
	assert.equal(K.sniff(read('authorized_keys')), 'authorized_keys');
	assert.equal(K.sniff(read('known_hosts')), 'known_hosts');
	assert.equal(K.sniff(read('config/config')), 'config');
});

// ── config ──
const blocks = C.parse(read('config/config'));
const G = (h) => {
	const m = new Map();
	for (const l of read(`config/G-${h}.txt`).split('\n')) {
		const [k, ...v] = l.split(' ');
		if (!k) continue;
		if (!m.has(k)) m.set(k, []);
		m.get(k).push(v.join(' '));
	}
	return m;
};

it('ssh -G 와 같은 값: 처음 값이 이김, IdentityFile 쌓임, Match host, ! 부정 패턴', () => {
	for (const h of ['bastion', 'app-web', 'app-legacy', 'git.example.test', 'db-1.example.test', 'other.example.test']) {
		const g = G(h);
		const r = C.resolve(blocks, h);
		for (const k of ['user', 'hostname', 'port', 'identitiesonly', 'stricthostkeychecking', 'forwardagent', 'controlpersist']) assert.equal(C.effective(r, k), g.get(k)[0], `${h} ${k}`);
		assert.equal(r.values.get('serveraliveinterval')?.values[0], g.get('serveraliveinterval')[0], h);
		assert.equal(r.values.get('proxyjump')?.values[0], g.get('proxyjump')?.[0], `${h} proxyjump`);
		assert.deepEqual(r.values.get('identityfile').values, g.get('identityfile'), `${h} identityfile`);
		assert.equal(C.expandTokens(r.values.get('controlpath').values[0], r).replace('~', '/root'), g.get('controlpath')[0], `${h} controlpath`);
		const lf = r.values.get('localforward')?.values[0]?.replace(/ (\w[\w.-]*):/, ' [$1]:');
		assert.equal(lf, g.get('localforward')?.[0], `${h} localforward`);
	}
});

it('무시된 설정과 점검', () => {
	const r = C.resolve(blocks, 'app-legacy');
	assert.ok(r.ignored.some((x) => x.entry.keyLc === 'user' && x.winner === 16));
	const bad = C.parse('Host *\n  User nobody\n  ForwardAgent yes\n  StrictHostKeyChecking no\n  UseRoaming no\n  Hostnmae x\nHost web\n  User deploy\n  IdentityFile a\n  IdentityFile b\n  IdentityFile c\n');
	const t = C.lint(bad).map((x) => `${x.level}:${x.title}`).join('|');
	assert.match(t, /error:Host \* 가 더 구체적인 Host 보다 위에 있음/);
	assert.match(t, /warning:모든 호스트에 ForwardAgent yes/);
	assert.match(t, /warning:StrictHostKeyChecking no/);
	assert.match(t, /UseRoaming: 없어졌거나 옛 이름/);
	assert.match(t, /error:모르는 옵션 Hostnmae/);
	assert.match(t, /IdentityFile 3개, IdentitiesOnly 없음/);
	assert.equal(C.resolve(bad, 'web').values.get('user').values[0], 'nobody');
	assert.deepEqual(C.lint(blocks).filter((x) => x.level === 'error'), []);
	assert.deepEqual(C.hostNames(blocks), ['bastion', 'app-legacy', 'git.example.test']);
});
