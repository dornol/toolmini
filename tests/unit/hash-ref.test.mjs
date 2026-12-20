import { it } from 'vitest';
// /hash 를 Python hashlib·hmac·zlib, pycryptodome, blake3, xxhash, openssl 과 맞춘다 (tests/fixtures/hash/ref.json, make.sh·Docker 시험 hash 가 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as H from '../../src/lib/hash.ts';
import { INPUTS, KEYS } from '../fixtures/hash/gen.mjs';

const REF = JSON.parse(fs.readFileSync(new URL('../fixtures/hash/ref.json', import.meta.url), 'utf8'));

it('17개 알고리즘: 블록 경계 앞뒤·빈 입력·한글·1 MiB 가 기준과 같다', async () => {
	const diff = [];
	for (const [n, d] of Object.entries(INPUTS)) for (const r of await H.hashAll(d)) if (REF.hash[n][r.name] !== r.hex) diff.push(`${n} ${r.name}: ${r.hex} ≠ ${REF.hash[n][r.name]}`);
	assert.deepEqual(diff, []);
	assert.deepEqual(Object.keys(REF.hash.abc).sort(), H.ALGOS.map((a) => a.name).sort());
});

it('글자 입력은 UTF-8 바이트로 해시한다', async () => {
	const s = new TextDecoder().decode(INPUTS.korean);
	assert.deepEqual(await H.hashAll(s), await H.hashAll(INPUTS.korean));
});

it('HMAC 6종: 짧은 키·한글 키·블록보다 긴 키(해시해서 씀)·블록과 같은 길이의 키가 Python hmac 과 같다', async () => {
	const diff = [];
	for (const [k, ref] of Object.entries(REF.hmac)) {
		const [kn, n] = k.split('/');
		for (const a of Object.keys(H.HMAC_ALGOS)) {
			const got = await H.hmac(a, KEYS[kn], INPUTS[n]);
			if (got !== ref[a]) diff.push(`${k} ${a}`);
		}
	}
	assert.deepEqual(diff, []);
	assert.equal(await H.hmac('HMAC-SHA256', '비밀 키', 'abc'), REF.hmac['korean/abc']['HMAC-SHA256']);
});

it('붙여 넣은 해시 비교: hex·HEX·콜론·Base64(URL-safe·= 없음)·sha256sum·openssl·SRI 꼴', () => {
	const hex = REF.hash.abc['SHA-256'];
	const b64 = Buffer.from(hex, 'hex').toString('base64');
	const ok = [
		hex,
		hex.toUpperCase(),
		hex.match(/../g).join(':').toUpperCase(),
		` ${b64} `,
		b64.replace(/=+$/, ''),
		b64.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'),
		`${hex}  abc.txt`,
		`${hex} *abc.txt`,
		`SHA2-256(abc.txt)= ${hex}`,
		`SHA256 (abc.txt) = ${hex}`,
		`sha256-${b64}`
	];
	for (const c of ok) assert.ok(H.hashMatches(c, hex), c);
	for (const c of ['', hex.slice(0, -2), hex + '00', `${REF.hash.abc['MD5']}  abc.txt`]) assert.ok(!H.hashMatches(c, hex), c);
	assert.equal(H.formatHash(hex, 'base64'), b64);
	assert.equal(H.formatHash(REF.hash.abc.CRC32, 'HEX'), REF.hash.abc.CRC32.toUpperCase());
});
