import { it } from 'vitest';
// htpasswd.ts: 만든 .htpasswd 를 nginx 1.31(Debian·Alpine)·Apache httpd 2.4.72 에 실제로 넣어 로그인되는지, Apache htpasswd 가 만든 줄을 우리가 검증하는지
// (tests/fixtures/htpasswd/make.sh)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as H from '../../src/lib/htpasswd.ts';
import { USERS } from '../fixtures/htpasswd/gen.mjs';

const FX = 'tests/fixtures/htpasswd/';
const tsv = (f) => fs.readFileSync(FX + f, 'utf8').trim().split('\n').map((l) => l.split('\t'));

it('서버마다 받는 해시 (맞는 비밀번호 200·틀린 비밀번호 401) = SUPPORT 표', () => {
	const rows = tsv('results.tsv').filter((r) => r[0] !== 'return');
	const name = { 'nginx-debian': 'nginx (Debian)', 'nginx-alpine': 'nginx (Alpine)', httpd: 'Apache httpd 2.4' };
	assert.equal(rows.length, USERS.length * 3);
	for (const [srv, user, algo, ok, bad] of rows) {
		assert.equal(bad, '401', `${srv} ${user}: 틀린 비밀번호`);
		assert.equal(ok === '200', H.SUPPORT[name[srv]][algo], `${srv} ${user} (${algo}): ${ok}`);
	}
	// 한글 비밀번호(UTF-8 바이트), : 가 든 비밀번호도
	assert.ok(rows.some((r) => r[1] === 'u_hangul' && r[3] === '200'));
	assert.ok(rows.some((r) => r[1] === 'u_colon' && r[0] === 'httpd' && r[3] === '200'));
	// 같은 location 의 return 은 auth_basic 보다 먼저: 비밀번호 없이도, 틀려도 200 (nginxSnippet 의 경고)
	for (const r of tsv('results.tsv').filter((r) => r[0] === 'return')) assert.deepEqual(r.slice(3), ['200', '200']);
	assert.match(H.nginxSnippet('/etc/nginx/.htpasswd', 'x'), /return 은 auth_basic 보다 먼저/);
	assert.match(fs.readFileSync(FX + 'versions.txt', 'utf8'), /Apache\/2\.4\.\d+[\s\S]*nginx\/1\.\d+\.\d+ \(Debian\)[\s\S]*\(Alpine\)/);
});

it('Apache htpasswd -v 가 우리 줄을 검증 (평문 빼고), 틀린 비밀번호는 거부', () => {
	const rows = tsv('verify.tsv');
	assert.equal(rows.length, USERS.filter((u) => u[1] !== 'plain').length);
	for (const [u, ok, bad] of rows) assert.deepEqual([ok, bad], ['ok', 'fail'], u);
});

it('Apache htpasswd 가 만든 줄(-B·-m·-s·-2·-5)을 우리가 검증', async () => {
	const text = fs.readFileSync(FX + 'theirs.htpasswd', 'utf8');
	const e = H.parseHtpasswd(text);
	assert.deepEqual(e.map((x) => x.user), ['r_bcrypt', 'r_apr1', 'r_sha1', 'r_sha256', 'r_sha512']);
	assert.deepEqual(e.map((x) => x.algo), ['bcrypt (cost 10)', 'apr1', 'SHA-1', 'sha256crypt', 'sha512crypt']);
	for (const x of e) {
		assert.deepEqual(await H.checkLogin(text, x.user, 'pw-real'), { found: true, ok: true, line: x.line }, x.user);
		assert.equal((await H.checkLogin(text, x.user, 'pw-reaL')).ok, false);
	}
	assert.ok(e[0].hash.startsWith('$2y$10$'), 'Apache 는 $2y$');
});

it('줄 만들기·읽기: 이름 검사, $2y$, 겹친 이름·줄 끝 공백·약한 해시', async () => {
	assert.match(await H.makeLine('a', 'p', 'bcrypt', 4), /^a:\$2y\$04\$/);
	assert.equal(await H.makeLine('a', 'p', 'plain'), 'a:{PLAIN}p');
	assert.equal(await H.makeLine('a', 'pw-sha1', 'sha1'), 'a:{SHA}' + Buffer.from(await crypto.subtle.digest('SHA-1', new TextEncoder().encode('pw-sha1'))).toString('base64'));
	await assert.rejects(H.makeLine('a:b', 'p', 'apr1'), /: 를 쓸 수 없습니다/);
	assert.equal(H.userError(''), '이름이 비었습니다');
	assert.match(H.userError(' x'), /공백/);
	const text = '# 주석\nalice:$apr1$abcdefgh$0123456789012345678901\nbob:{SHA}AAAAAAAAAAAAAAAAAAAAAAAAAAA= \nalice:{PLAIN}x\nbroken\n\ncarol:$2y$05$abcdefghijklmnopqrstuuAbCdEfGhIjKlMnOpQrStUvWxYz01234\n';
	const e = H.parseHtpasswd(text);
	assert.deepEqual(e.map((x) => [x.line, x.user]), [[2, 'alice'], [3, 'bob'], [4, 'alice'], [5, 'broken'], [7, 'carol']]);
	assert.ok(e[0].issues.some((i) => /APR1/.test(i)));
	assert.ok(e[1].issues.some((i) => /줄 끝에 공백/.test(i)));
	assert.ok(e[2].issues.some((i) => /2번째 줄과 이름이 같음/.test(i)) && e[2].issues.some((i) => /평문/.test(i)));
	assert.equal(e[3].algo, '형식 오류');
	assert.ok(e[4].issues.some((i) => /cost 가 10 보다 낮음/.test(i)));
	// 서버처럼 첫 줄만 본다
	assert.deepEqual(await H.checkLogin(text, 'alice', 'x'), { found: true, ok: false, line: 2 });
	assert.deepEqual(await H.checkLogin(text, 'nobody', 'x'), { found: false, ok: false });
	assert.match(H.apacheSnippet('/etc/apache2/.htpasswd', 'Admin "x"'), /AuthName "Admin \\"x\\""/);
	assert.match(H.cliHint('bcrypt', 'alice', '/etc/nginx/.htpasswd'), /^# .*\nhtpasswd -B -C 10 -c \/etc\/nginx\/\.htpasswd alice/);
});
