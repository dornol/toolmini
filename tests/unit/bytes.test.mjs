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
