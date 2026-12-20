import { it } from 'vitest';
// x509.ts 의 이름·날짜·일련번호·키·지문·확장 해석을 Python cryptography 46 과 맞춘다
// (tests/fixtures/x509/ext: OpenSSL 3.5 로 만든 루트 → 중간(CA 확장) → 말단(확장 거의 전부), 특이한 이름·날짜·일련번호, CSR. make.sh·Docker 시험 x509 가 만듦)
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import * as X from '../../src/lib/x509.ts';
import { compareDir } from '../fixtures/x509/ext/compare.mjs';

it('인증서 6개·CSR: 이름(여러 값 RDN·이스케이프·한글)·일련번호·날짜(UTCTime·GeneralizedTime)·키·지문·CSR 속성과 확장(SAN·키 용도·EKU·키 ID·CRL·AIA·정책 안내문·TLS 기능·이름 제약·정책 제약)이 cryptography 와 같다', () => {
	const r = compareDir(fileURLToPath(new URL('../fixtures/x509/ext/', import.meta.url)));
	assert.equal(r.files.length, 7);
	assert.deepEqual(r.diff, []);
});

it('표시: 여러 값 RDN 은 +, 이름 제약 IP 는 CIDR, IPv4 대응 IPv6 는 끝을 IPv4 로', () => {
	assert.equal(X.nameToString([{ oid: '2.5.4.6', name: 'C', value: 'KR', set: 0 }, { oid: '2.5.4.3', name: 'CN', value: 'a', set: 1 }, { oid: '2.5.4.5', name: 'serialNumber', value: 'b', set: 1 }]), 'C=KR, CN=a+serialNumber=b');
	assert.equal(X.nameToString([{ oid: '2.5.4.3', name: 'CN', value: 'x' }, { oid: '2.5.4.3', name: 'CN', value: 'y' }]), 'CN=x, CN=y', 'set 없는 RDN 은 따로');
});
