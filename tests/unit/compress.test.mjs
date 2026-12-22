import { it } from 'vitest';
// compress.ts (/base64 의 gzip 칸): Python 3.13 zlib·GNU gzip 1.13 이 만든 파일을 풀고, 우리가 만든 것을 Python 이 푸는지
// (tests/fixtures/compress: make.sh·make.py 가 files/·files.json·ref.json, gen.mjs 가 cases.json, Docker 시험 compress 가 다시 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import * as Z from '../../src/lib/compress.ts';

const FX = new URL('../fixtures/compress/', import.meta.url);
const META = JSON.parse(fs.readFileSync(new URL('files.json', FX), 'utf8'));
const REF = JSON.parse(fs.readFileSync(new URL('ref.json', FX), 'utf8'));
const C = JSON.parse(fs.readFileSync(new URL('cases.json', FX), 'utf8'));
const file = (n) => new Uint8Array(fs.readFileSync(new URL(`files/${n}`, FX)));
const sha = (b) => createHash('sha256').update(b).digest('hex');

it(`Python·GNU gzip 이 만든 시험 파일 ${Object.keys(META).length}개: 풀면 원본과 같고, 망가진 것은 Python 처럼 거부`, () => {
	for (const [n, m] of Object.entries(META)) {
		if (m.error) {
			assert.throws(() => Z.inflate(file(n)), /잘렸|맞지 않습니다|망가진|거리|부호|블록/, n);
			continue;
		}
		const r = Z.inflate(file(n));
		assert.equal(r.bytes.length, m.length, n);
		assert.equal(sha(r.bytes), m.sha256, n);
	}
});

it('형식 짐작과 머리 읽기: gzip 이름·시각·OS·압축 수준, zlib 수준, 멤버 여럿, 뒤에 붙은 바이트', () => {
	assert.equal(Z.sniff(file('py-gzip-6.gz')), 'gzip');
	assert.equal(Z.sniff(file('py-zlib-9.z')), 'zlib');
	assert.equal(Z.sniff(file('py-raw.deflate')), null);
	const g = Z.inflate(file('gnu-gzip-9.gz'));
	assert.equal(g.header.name, 'orders.csv');
	assert.equal(g.header.os, 'Unix');
	assert.equal(g.header.level, '가장 작게 (-9)');
	assert.equal(g.header.mtime.toISOString(), '2026-01-01T00:00:00.000Z');
	assert.equal(Z.inflate(file('gnu-gzip-1n.gz')).header.mtime, undefined);
	assert.equal(Z.inflate(file('gnu-gzip-1n.gz')).header.level, '가장 빠르게 (-1)');
	assert.equal(Z.inflate(file('py-gzip-name.gz')).header.name, 'orders.csv');
	assert.deepEqual(['py-zlib-1.z', 'py-zlib-6.z', 'py-zlib-9.z', 'py-zlib-0.z'].map((n) => Z.inflate(file(n)).zlibLevel), ['가장 빠르게', '보통 (기본값)', '가장 작게', '가장 빠르게']);
	const m = Z.inflate(file('multi.gz'));
	assert.equal(m.members, 2);
	assert.match(m.notes[0], /멤버 2개/);
	assert.match(Z.inflate(file('padded.gz')).notes[0], /0 바이트 512개/);
	assert.match(Z.inflate(file('trailing.gz')).notes[0], /다른 바이트 4개/);
	assert.equal(Z.inflate(file('py-raw.deflate'), 'raw').format, 'raw');
});

it('망가진 파일의 오류 문구', () => {
	assert.throws(() => Z.inflate(file('truncated.gz')), /잘렸습니다/);
	assert.throws(() => Z.inflate(file('badcrc.gz')), /CRC32 가 맞지 않습니다/);
	assert.throws(() => Z.inflate(file('badadler.z')), /Adler-32 가 맞지 않습니다/);
	assert.throws(() => Z.inflate(Uint8Array.of(0x1f, 0x8b, 9, 0, 0, 0, 0, 0, 0, 3)), /deflate\(8\)가 아닙니다/);
	assert.throws(() => Z.inflate(Uint8Array.of(0xff, 0xff), 'raw'), /블록 형식|부호|잘렸/);
});

it('우리가 만든 gzip·zlib·raw (node CompressionStream) 를 Python 이 풀면 원본, 우리도 풀면 원본', () => {
	assert.deepEqual(Object.keys(C.ours).length, 12);
	for (const [k, v] of Object.entries(C.ours)) {
		assert.deepEqual(REF[k], { sha256: v.sha256, length: v.length }, k);
		const r = Z.inflate(new Uint8Array(Buffer.from(v.b64, 'base64')), v.format);
		assert.equal(sha(r.bytes), v.sha256, k);
	}
});

it('CRC32·Adler-32 (알려진 값), 입력 읽기 (Base64·URL-safe·16진수)', () => {
	const t = new TextEncoder().encode('123456789');
	assert.equal(Z.crc32(t), 0xcbf43926);
	assert.equal(Z.adler32(t), 0x091e01de);
	assert.equal(Z.adler32(new TextEncoder().encode('Wikipedia')), 0x11e60398);
	const gz = file('gnu-gzip-1n.gz');
	const b64 = Buffer.from(gz).toString('base64');
	assert.ok(b64.startsWith('H4sI'));
	assert.deepEqual(Z.readInput(b64), { bytes: gz, as: 'base64' });
	assert.deepEqual(Z.readInput(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')).bytes, gz);
	assert.deepEqual(Z.readInput(Buffer.from(gz).toString('hex')), { bytes: gz, as: 'hex' });
	assert.deepEqual(Z.readInput('1f 8b 08 00').bytes, Uint8Array.of(0x1f, 0x8b, 8, 0));
	assert.throws(() => Z.readInput('not base64!'), /Base64 나 16진수가 아닙니다/);
	assert.equal(Z.ratio(1000, 250), '25%');
});

it('긴 글·무작위 바이트를 만들고 풀면 그대로 (모든 형식)', async () => {
	const big = new TextEncoder().encode('가나다 abc 123 '.repeat(20000) + Math.random());
	const rnd = Uint8Array.from({ length: 50000 }, (_, i) => (i * 2654435761) >>> 24);
	for (const data of [big, rnd, new Uint8Array(0)])
		for (const f of ['gzip', 'zlib', 'raw']) assert.equal(sha(Z.inflate(await Z.deflate(data, f), f).bytes), sha(data), `${f} ${data.length}`);
});
