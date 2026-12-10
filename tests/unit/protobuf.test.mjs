import { it } from 'vitest';
// protobuf.ts 단위 테스트: protoc(libprotoc 35.1) --encode·--decode_raw 로 만든 기준값과 비교 (../pb)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../../src/lib/protobuf.ts';
const D = new URL('../fixtures/protobuf/', import.meta.url).pathname;
const t = (name, fn) => it(name, fn);
const raw = (bytes) => { try { return P.toDecodeRaw(P.parseFields(bytes).fields); } catch { return 'FAIL'; } };
t('protoc 로 만든 메시지 3개 (모든 스칼라·중첩·map·oneof·enum·최대 필드 번호·proto2 그룹·빈 메시지) = decode_raw', () => {
	for (const f of ['m1', 'g1', 'm0']) assert.equal(raw(new Uint8Array(fs.readFileSync(D + f + '.bin'))), fs.readFileSync(D + f + '.raw', 'utf8'), f);
});
t('무작위 400개 (그중 57개는 깨진 입력) 모두 protoc 와 같은 결과·같은 거부', () => {
	const cases = JSON.parse(fs.readFileSync(D + 'fuzz.json', 'utf8'));
	assert.equal(cases.length, 400);
	for (const c of cases) assert.equal(raw(Uint8Array.from(Buffer.from(c.hex, 'hex'))), c.raw, c.hex);
});
t('입력 형식: 16진수(공백·0x·콤마·\\x)·Base64·Base64url', () => {
	for (const s of ['089601', '08 96 01', '0x08,0x96,0x01', '\\x08\\x96\\x01', 'CJYB', 'CJYB\n', '08:96:01']) assert.deepEqual([...P.parseInput(s).bytes], [8, 0x96, 1], s);
	assert.deepEqual([...P.parseInput('-_8').bytes], [0xfb, 0xff]);
	assert.throws(() => P.parseInput('zz!!'), P.ProtoError);
	assert.throws(() => P.parseInput('   '), P.ProtoError);
});
t('gRPC 프레임: 메시지·트레일러·압축 표시, 맞지 않으면 null', () => {
	const m = Uint8Array.from([8, 0x96, 1]);
	const frame = (flag, b) => Uint8Array.from([flag, 0, 0, 0, b.length, ...b]);
	const tr = new TextEncoder().encode('grpc-status:0\r\n');
	const fr = P.splitGrpcFrames(Uint8Array.from([...frame(0, m), ...frame(0x80, tr)]));
	assert.deepEqual(fr.map((f) => [f.compressed, f.trailer, f.data.length]), [[false, false, 3], [false, true, tr.length]]);
	assert.equal(P.splitGrpcFrames(frame(1, m))[0].compressed, true);
	assert.equal(P.splitGrpcFrames(m), null);
	assert.equal(P.splitGrpcFrames(Uint8Array.from([0, 0, 0, 0, 9, 1])), null);
});
t('해석: zigzag·int64·float·niceFloat·문자열 판정·packed', () => {
	assert.equal(P.zigzag(1n), -1n);
	assert.equal(P.zigzag(4294967294n), 2147483647n);
	assert.equal(P.asInt64(0xffffffffffffffffn), -1n);
	assert.equal(P.f32(Uint8Array.from([0, 0, 0x80, 0x3f])), 1);
	assert.ok(P.niceFloat(0.0625, true) && P.niceFloat(12345.67, false) && !P.niceFloat(NaN, false) && !P.niceFloat(-1.819e28, true));
	assert.equal(P.asText(new TextEncoder().encode('한글 ok')), '한글 ok');
	assert.equal(P.asText(Uint8Array.from([0, 1])), null);
	assert.deepEqual(P.asPackedVarints(Uint8Array.from([1, 0xac, 2])), [1n, 300n]);
	const f = (hex) => P.parseFields(P.parseInput(hex).bytes).fields[0];
	assert.equal(P.lenKind(f('0a0568656c6c6f')), 'string', '"hello" 는 문자열');
	assert.equal(P.lenKind(f('0a020801')), 'message');
	assert.equal(P.lenKind(f('0a0301ac02')), 'packed');
	assert.equal(P.lenKind(f('0a080000c03f000010c0')), 'bytes');
});
