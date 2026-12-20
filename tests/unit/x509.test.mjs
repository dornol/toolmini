import { it } from 'vitest';
// x509.ts 서명 검증 단위 테스트. OpenSSL 3.5 가 만든 인증서(../fixtures/x509, make.sh 로 다시 만듦):
// RSA PKCS#1(SHA-1~512, 2049비트)·RSA-PSS(솔트 0·20·32·48, MGF1 해시가 다른 것, rsa-pss 키)·ECDSA·EdDSA·ML-DSA, CSR, 3단 체인
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as X from '../../src/lib/x509.ts';
import { checkDir } from './x509-check.mjs';

const D = new URL('../fixtures/x509/', import.meta.url).pathname;
const t = (name, fn) => it(name, fn, 60000);

t('OpenSSL 3.5 인증서: 서명 방식마다 검증 통과, 바뀐 tbs·서명은 거부, CSR·체인', () => {
	const files = checkDir(D);
	const alg = (f) => X.parseInputText(fs.readFileSync(D + f, 'utf8')).items[0].cert.sigAlg;
	assert.deepEqual(alg('pss-mgf256.pem').pss, { hash: 'SHA-384', mgfHash: 'SHA-256', saltLen: 48 });
	assert.equal(alg('pss-salt20.pem').pss.saltLen, 20);
	assert.equal(alg('pss-salt0.pem').pss.saltLen, 0);
	assert.ok(files.includes('mldsa65.pem'));
});
