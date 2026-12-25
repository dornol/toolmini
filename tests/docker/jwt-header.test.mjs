import { it } from 'vitest';
// /jwt 헤더 점검(headerFindings)을 실제 라이브러리가 만든 토큰으로: Python PyJWT 2.10 이 OpenSSL 키(tests/fixtures/jwtkeys)로
// jwk 헤더(자기 공개 키·다른 키)·x5c(자체 서명 인증서)·jku·경로 kid·alg none 토큰을 만들고, 우리가 그 토큰을 짚는지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as J from '../../src/lib/jwt.ts';

const KEYS = path.resolve(new URL('../fixtures/jwtkeys/', import.meta.url).pathname);

it('PyJWT 가 만든 토큰: 스스로 보증한 jwk·x5c 는 오류, 다른 키의 jwk·jku·kid 는 경고, none 은 오류, 평범한 토큰은 조용', () => {
	execFileSync('docker', ['build', '-q', '-t', 'toolmini-jwthdr-py', '-'], { input: 'FROM python:3.13-slim\nRUN pip install -q "pyjwt[crypto]==2.10.1"\n', stdio: ['pipe', 'ignore', 'inherit'] });
	const py = `
import jwt, json, base64
from jwt.algorithms import ECAlgorithm, RSAAlgorithm
from cryptography.hazmat.primitives import serialization
from cryptography import x509
ec = serialization.load_pem_private_key(open('/k/p256.pem','rb').read(), None)
rsa = serialization.load_pem_private_key(open('/k/rsa.pem','rb').read(), None)
cert = x509.load_pem_x509_certificate(open('/k/p256.crt','rb').read())
x5c = base64.b64encode(cert.public_bytes(serialization.Encoding.DER)).decode()
p = {"sub": "x"}
out = {
  "self_jwk": jwt.encode(p, ec, algorithm="ES256", headers={"jwk": ECAlgorithm.to_jwk(ec.public_key(), as_dict=True)}),
  "other_jwk": jwt.encode(p, ec, algorithm="ES256", headers={"jwk": RSAAlgorithm.to_jwk(rsa.public_key(), as_dict=True)}),
  "self_rsa_jwk": jwt.encode(p, rsa, algorithm="RS256", headers={"jwk": RSAAlgorithm.to_jwk(rsa.public_key(), as_dict=True)}),
  "x5c": jwt.encode(p, ec, algorithm="ES256", headers={"x5c": [x5c]}),
  "jku": jwt.encode(p, rsa, algorithm="RS256", headers={"jku": "https://attacker.example/jwks.json", "kid": "../../../dev/null"}),
  "none": jwt.encode(p, None, algorithm="none"),
  "plain": jwt.encode(p, rsa, algorithm="RS256", headers={"kid": "2026-key-1"}),
  # RFC 7797: PyJWT 는 b64=False 면 내용을 떼어 낸(detached) "헤더..서명" 을 만든다. crit 은 직접 넣는다
  "b64": jwt.api_jws.encode(b'{"sub":"x"}', ec, algorithm="ES256", headers={"b64": False, "crit": ["b64"]}),
  "b64_nocrit": jwt.api_jws.encode(b'{"sub":"x"}', ec, algorithm="ES256", headers={"b64": False}),
  "crit_bad": jwt.encode(p, ec, algorithm="ES256", headers={"crit": ["kid"], "kid": "k1"}),
}
print(json.dumps(out))
`;
	const out = JSON.parse(execFileSync('docker', ['run', '--rm', '-v', `${KEYS}:/k:ro`, 'toolmini-jwthdr-py', 'python', '-c', py], { encoding: 'utf8' }));
	const f = (k) => J.headerFindings(out[k]).map((x) => `${x.level}: ${x.title}`);
	assert.deepEqual(f('self_jwk'), ['error: 헤더 키(jwk)로 서명이 맞음: 토큰이 스스로 보증함']);
	assert.deepEqual(f('self_rsa_jwk'), ['error: 헤더 키(jwk)로 서명이 맞음: 토큰이 스스로 보증함']);
	assert.deepEqual(f('other_jwk'), ['warning: 헤더에 키(jwk)가 있음 (그 키로는 서명이 맞지 않음)']);
	assert.deepEqual(f('x5c'), ['error: 헤더 키(x5c 첫 인증서)로 서명이 맞음: 토큰이 스스로 보증함', 'info: x5c 인증서 1개']);
	assert.deepEqual(f('jku'), ['warning: 헤더 jku: https://attacker.example/jwks.json', 'warning: kid 에 경로·SQL 로 보이는 글자: "../../../dev/null"']);
	assert.deepEqual(f('none'), ['error: alg: none']);
	assert.deepEqual(f('plain'), []);
	// PyJWT 의 RFC 7797 토큰: 헤더는 그대로 읽고, 가운데가 비어 있다
	assert.equal(out.b64.split('.')[1], '');
	assert.deepEqual(f('b64'), ['warning: crit: b64', 'info: b64: false (서명 입력에 내용을 그대로 씀)']);
	assert.match(J.headerFindings(out.b64_nocrit).at(-1).detail, /crit 에 넣어야 하는데 빠져 있습니다/);
	assert.deepEqual(f('crit_bad'), ['error: crit 이 규칙에 맞지 않음: ["kid"]']);
	// RFC 7797 서명 입력은 "헤더.내용 그대로": PyJWT 가 떼어 낸 내용을 가운데에 다시 넣으면 우리 verifyToken 이 맞다고 하고, 내용이 다르면 아니라고 한다
	const p256 = J.parseKey(fs.readFileSync(path.join(KEYS, 'p256.pem'), 'utf8')).key;
	const [h64, , sig] = out.b64.split('.');
	assert.equal(J.verifyToken(`${h64}.{"sub":"x"}.${sig}`, p256), true);
	assert.equal(J.verifyToken(`${h64}.{"sub":"y"}.${sig}`, p256), false);
	assert.equal(J.verifyToken(out.b64, p256), false);
	assert.match(J.headerFindings(`${h64}.{"sub":"x"}.${sig}`).at(-1).detail, /가운데의 내용 그대로를 서명 입력으로 검증합니다/);
	assert.match(J.headerFindings(out.b64).at(-1).detail, /내용 없이는 서명을 검증할 수 없습니다/);
	// 우리 검증과 PyJWT 의 서명이 맞는지도: 자기 jwk 토큰은 원래 키로도 맞다
	assert.ok(J.verifyToken(out.self_jwk, J.parseKey(fs.readFileSync(path.join(KEYS, 'p256.pem'), 'utf8')).key));
}, 600000);
