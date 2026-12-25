import { it } from 'vitest';
// /jwt 헤더 점검 (jwt.ts headerFindings): 토큰이 스스로 키를 담거나 가리키는 헤더. 키는 OpenSSL 이 만든 것 (tests/fixtures/jwtkeys),
// 토큰은 그 키로 서명한다 (verifyToken 은 PyJWT·jjwt 와 교차 확인됨: tests/docker/jwt.test.mjs)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as J from '../../src/lib/jwt.ts';

const read = (f) => fs.readFileSync(new URL(`../fixtures/jwtkeys/${f}`, import.meta.url), 'utf8');
const P256 = J.parseKey(read('p256.pem')).key;
const RSA = J.parseKey(read('rsa.pem')).key;
const ED = J.parseKey(read('ed25519.pem')).key;
const titles = (tok, v) => J.headerFindings(tok, v).map((f) => `${f.level}: ${f.title}`);
const certB64 = read('p256.crt').replace(/-----[^-]+-----/g, '').replace(/\s/g, '');

it('jwk 헤더: 그 키로 서명이 맞으면 "스스로 보증" 오류, 다른 키면 경고 (키 종류 셋)', () => {
	for (const [k, alg] of [[P256, 'ES256'], [RSA, 'RS256'], [ED, 'EdDSA']]) {
		const self = J.encode({ alg, jwk: J.toJwk(J.publicOf(k)) }, { sub: 'x' }, k);
		assert.deepEqual(titles(self), ['error: 헤더 키(jwk)로 서명이 맞음: 토큰이 스스로 보증함'], alg);
		const other = J.encode({ alg, jwk: J.toJwk(J.publicOf(k === RSA ? P256 : RSA)) }, { sub: 'x' }, k);
		assert.deepEqual(titles(other), ['warning: 헤더에 키(jwk)가 있음 (그 키로는 서명이 맞지 않음)'], alg);
	}
	const broken = J.encode({ alg: 'ES256', jwk: { kty: 'EC', crv: 'P-256' } }, { sub: 'x' }, P256);
	assert.deepEqual(titles(broken).map((t) => t.split(':')[0]), ['warning']);
	assert.match(titles(broken)[0], /헤더 키\(jwk\)를 읽지 못함/);
});

it('x5c 헤더: 첫 인증서(OpenSSL 자체 서명) 공개 키로 서명이 맞으면 오류, 사슬 확인 안내', () => {
	const self = J.encode({ alg: 'ES256', x5c: [certB64] }, { sub: 'x' }, P256);
	assert.deepEqual(titles(self), ['error: 헤더 키(x5c 첫 인증서)로 서명이 맞음: 토큰이 스스로 보증함', 'info: x5c 인증서 1개']);
	const other = J.encode({ alg: 'RS256', x5c: [certB64, certB64] }, { sub: 'x' }, RSA);
	assert.deepEqual(titles(other), ['warning: 헤더에 키(x5c 첫 인증서)가 있음 (그 키로는 서명이 맞지 않음)', 'info: x5c 인증서 2개']);
});

it('jku·x5u·수상한 kid·alg none(대소문자)·HS 를 공개 키로 검증', () => {
	const t = J.encode({ alg: 'RS256', jku: 'https://attacker.example/jwks.json', x5u: 'https://attacker.example/c.pem', kid: '../../../../dev/null' }, { sub: 'x' }, RSA);
	assert.deepEqual(titles(t), ['warning: 헤더 jku: https://attacker.example/jwks.json', 'warning: 헤더 x5u: https://attacker.example/c.pem', 'warning: kid 에 경로·SQL 로 보이는 글자: "../../../../dev/null"']);
	for (const kid of ["x' UNION SELECT 'k", 'a;b', 'C:\\keys\\a']) assert.equal(J.headerFindings(J.encode({ alg: 'RS256', kid }, {}, RSA)).length, 1, kid);
	for (const kid of ['2024-key-1', 'abc_DEF.v2', 'b3f1c2']) assert.deepEqual(J.headerFindings(J.encode({ alg: 'RS256', kid }, {}, RSA)), [], kid);
	const none = (alg) => `${J.b64url(new TextEncoder().encode(JSON.stringify({ alg })))}.${J.b64url(new TextEncoder().encode('{"sub":"x"}'))}.`;
	for (const a of ['none', 'None', 'NONE']) assert.deepEqual(titles(none(a)), [`error: alg: ${a}`]);
	// HS 토큰을 공개 키(PEM·인증서·JWK)로 검증하려 함. 진짜 비밀이면 조용
	const hs = J.encode({ alg: 'HS256' }, { sub: 'x' }, J.secretKey('s'.repeat(32), 'utf8'));
	for (const v of [J.publicPem(RSA), read('p256.crt'), JSON.stringify(J.toJwk(J.publicOf(RSA)))]) assert.deepEqual(titles(hs, v), ['error: HS 토큰을 공개 키로 검증하려 함 (알고리즘 혼동)']);
	assert.deepEqual(titles(hs, 's'.repeat(32)), []);
	// 평범한 토큰·깨진 토큰은 아무것도 없다
	assert.deepEqual(J.headerFindings(J.encode({ alg: 'ES256', typ: 'JWT', kid: 'k1' }, { sub: 'x' }, P256)), []);
	assert.deepEqual(J.headerFindings('not.a.jwt'), []);
	assert.deepEqual(J.headerFindings('Bearer ' + J.encode({ alg: 'RS256', jku: 'https://a.example/k' }, {}, RSA)).length, 1);
});

it('crit (RFC 7515 4.1.11): 맞는 crit 은 경고, 빈 배열·문자열·등록된 이름·헤더에 없는 이름은 오류. b64:false 는 안내 (crit 에 b64 가 없으면 그것도)', async () => {
	const t = (h) => titles(J.encode({ alg: 'ES256', ...h }, { sub: 'x' }, P256));
	assert.deepEqual(t({ crit: ['exp'], exp: 1 }), ['warning: crit: exp']);
	assert.deepEqual(t({ crit: ['http://example.com/ext', 'b2'], 'http://example.com/ext': true, b2: 1 }), ['warning: crit: http://example.com/ext, b2']);
	for (const [crit, why] of [
		[[], '비어 있지 않은 문자열 배열'],
		['exp', '비어 있지 않은 문자열 배열'],
		[[''], '비어 있지 않은 문자열 배열'],
		[[1], '비어 있지 않은 문자열 배열'],
		[['alg'], 'alg 는 등록된 헤더'],
		[['kid'], 'kid 는 등록된 헤더'],
		[['missing'], 'crit 의 missing 가 헤더에 없습니다']
	]) {
		const f = J.headerFindings(J.encode({ alg: 'ES256', crit, ...(crit[0] === 'kid' ? { kid: 'k1' } : {}) }, { sub: 'x' }, P256));
		assert.equal(f.length, 1, JSON.stringify(crit));
		assert.equal(f[0].level, 'error');
		assert.equal(f[0].title, `crit 이 규칙에 맞지 않음: ${JSON.stringify(crit)}`);
		assert.match(f[0].detail, new RegExp(why.replace(/[()]/g, '\\$&')));
	}
	const ok = J.headerFindings(J.encode({ alg: 'ES256', b64: false, crit: ['b64'] }, { sub: 'x' }, P256));
	assert.deepEqual(ok.map((f) => `${f.level}: ${f.title}`), ['warning: crit: b64', 'info: b64: false (서명 입력에 내용을 그대로 씀)']);
	assert.doesNotMatch(ok[1].detail, /빠져 있습니다/);
	const noCrit = J.headerFindings(J.encode({ alg: 'ES256', b64: false }, { sub: 'x' }, P256));
	assert.deepEqual(noCrit.map((f) => f.level), ['info']);
	assert.match(noCrit[0].detail, /b64 를 crit 에 넣어야 하는데 빠져 있습니다/);
	// RFC 7797 서명 입력 "헤더.내용 그대로": 내용이 가운데 있으면 verifyToken 이 검증한다 (Node crypto 로 직접 서명), 떼어 내면 안내만
	const h64 = Buffer.from(JSON.stringify({ alg: 'ES256', b64: false, crit: ['b64'] })).toString('base64url');
	const raw = '{"sub":"raw $ text"}';
	const crypto = await import('node:crypto');
	const sig = crypto.sign('sha256', Buffer.from(`${h64}.${raw}`), { key: crypto.createPrivateKey(read('p256.pem')), dsaEncoding: 'ieee-p1363' }).toString('base64url');
	assert.equal(J.verifyToken(`${h64}.${raw}.${sig}`, P256), true);
	assert.equal(J.verifyToken(`${h64}.${raw.replace('raw', 'RAW')}.${sig}`, P256), false);
	assert.match(J.headerFindings(`${h64}.${raw}.${sig}`).at(-1).detail, /가운데의 내용 그대로를 서명 입력으로 검증합니다/);
	assert.match(J.headerFindings(`${h64}..${sig}`).at(-1).detail, /내용 없이는 서명을 검증할 수 없습니다/);
	// b64: true 나 crit 이 없는 평범한 토큰은 조용
	assert.deepEqual(t({ b64: true }), []);
});
