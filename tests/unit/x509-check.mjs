// x509.test.mjs·tests/docker/jwt.test.mjs 가 함께 쓰는 확인: 폴더 안 OpenSSL 인증서의 서명 검증
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as X from '../../src/lib/x509.ts';

/** 한 폴더(make.sh 결과)의 인증서를 모두 확인 */
export function checkDir(dir) {
	const files = fs.readdirSync(dir).filter((f) => f.endsWith('.pem') && f !== 'chain.pem' && !f.startsWith('csr'));
	assert.ok(files.length >= 18, String(files.length));
	for (const f of files) {
		const { items } = X.parseInputText(fs.readFileSync(dir + '/' + f, 'utf8'));
		assert.equal(items[0].kind, 'certificate', `${f}: ${items[0].error}`);
		const c = items[0].cert;
		assert.deepEqual(X.verifySignature(c, c.publicKey), { ok: true }, `${f} ${c.sigAlg.name}`);
		// 서명 대상(tbs) 한 비트를 바꾸면 거부
		const bad = { ...c, tbs: c.tbs.slice() };
		bad.tbs[bad.tbs.length - 3] ^= 1;
		assert.equal(X.verifySignature(bad, c.publicKey).ok, false, `${f}: 바뀐 tbs 를 받아들임`);
		// 서명 한 비트
		const bs = { ...c, signature: c.signature.slice() };
		bs.signature[bs.signature.length >> 1] ^= 1;
		assert.equal(X.verifySignature(bs, c.publicKey).ok, false, `${f}: 바뀐 서명을 받아들임`);
	}
	const csr = X.parseInputText(fs.readFileSync(dir + '/csr-pss.pem', 'utf8')).items[0];
	assert.equal(csr.kind, 'csr');
	assert.deepEqual(X.verifySignature(csr.csr, csr.csr.publicKey), { ok: true });
	const chain = X.parseInputText(fs.readFileSync(dir + '/chain.pem', 'utf8')).items.map((i) => i.cert);
	const r = X.analyzeChain(chain);
	assert.deepEqual(r.order, [0, 1, 2]);
	assert.deepEqual(r.links.map((l) => [l.issuerIndex, l.verify?.ok, l.selfSigned]), [[1, true, false], [2, true, false], [2, true, true]]);
	// 다른 키로는 거부: 말단을 루트 키로
	// 키 종류가 다르면 "지원하지 않음"(null)이 아니라 거부와 그 이유
	assert.deepEqual(X.verifySignature(chain[0], chain[2].publicKey), { ok: false, reason: '서명 알고리즘과 키 종류가 다릅니다' });
	assert.deepEqual(X.verifySignature(chain[1], chain[0].publicKey), { ok: false, reason: '서명 알고리즘과 키 종류가 다릅니다' });
	assert.equal(X.verifySignature(chain[1], chain[1].publicKey).ok, false);
	return files;
}

