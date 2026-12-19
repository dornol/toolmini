import { it } from 'vitest';
// bytes: 바이트 출력 형식 (src/lib/bytes.ts)
import assert from 'node:assert/strict';
import * as B from '../../src/lib/bytes.ts';

it('toUnsigned는 바이트를 0~255 십진수로 쉼표로 잇는다', () => {
	const b = B.parseBytes('7JWI', 'base64');
	assert.equal(B.toUnsigned(b), '236, 149, 136');
	assert.equal(B.toJavaArray(b), 'new byte[] {-20, -107, -120}');
	assert.equal(B.toUnsigned(Uint8Array.from([0, 127, 128, 255])), '0, 127, 128, 255');
	assert.equal(B.toUnsigned(new Uint8Array()), '');
});

it('detectByteFormat: 배열·16진수(0x·\\x 여러 번)·Base64, Java 선언도 배열로 읽는다', () => {
	assert.equal(B.detectByteFormat('new byte[] {-20, -107}'), 'array');
	assert.equal(B.detectByteFormat('[72, 101, 108]'), 'array');
	assert.equal(B.detectByteFormat('private static final byte[] MAGIC = {0x50, 0x4b, 3, 4};'), 'array');
	assert.equal(B.detectByteFormat('\\xec\\x95\\x88'), 'hex');
	assert.equal(B.detectByteFormat('0xec 0x95 0x88'), 'hex');
	assert.equal(B.detectByteFormat('ec:95:88'), 'hex');
	assert.equal(B.detectByteFormat('7JWI'), 'base64');
	assert.deepEqual([...B.parseBytes('private static final byte[] MAGIC = {0x50, 0x4b, 3, 4};', 'array')], [0x50, 0x4b, 3, 4]);
	assert.deepEqual([...B.parseBytes('\\xec\\x95\\x88', 'hex')], [0xec, 0x95, 0x88]);
});
