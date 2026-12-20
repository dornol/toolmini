import { it } from 'vitest';
// bytes.ts 를 Java 21·Python 3.13 과 맞춘다 (tests/fixtures/bytes, make.sh·Docker 시험 bytes 가 만듦):
// 실수 표기는 Double·Float.toString(JDK 19+ 최단 왕복) 6천여 개(경계·비정규 수·10의 거듭제곱 근처·무작위 비트), 정수는 ByteBuffer·struct,
// 문자열은 String.getBytes(UTF-16BE·LE·UTF-8), b'' 표기는 Python 이 eval 한 값과 repr
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as B from '../../src/lib/bytes.ts';
import { cases } from '../fixtures/bytes/gen.mjs';

const FX = new URL('../fixtures/bytes/', import.meta.url);
const C = cases();
const JAVA = fs.readFileSync(new URL('ref-java.tsv', FX), 'utf8').trim().split('\n').map((l) => l.split('\t'));
const PY = JSON.parse(fs.readFileSync(new URL('ref-python.json', FX), 'utf8'));
const hex = (b) => Buffer.from(b).toString('hex');

it('실수 → 글: Java Double.toString·Float.toString 과 모두 같다', () => {
	const diffs = [];
	let n = 0;
	for (const [kind, h, want] of JAVA) {
		if (kind !== 'f64' && kind !== 'f32') continue;
		n++;
		const v = B.decodeFloat(Buffer.from(h, 'hex'), 'BE');
		const got = B.formatFloat(v, kind === 'f64' ? 64 : 32);
		if (got !== want) diffs.push(`${kind} ${h}: ${got} ≠ ${want}`);
	}
	assert.equal(n, C.f64.length + C.f32.length);
	assert.deepEqual(diffs.slice(0, 20), [], `${diffs.length}개 다름`);
});

it('짧은 후보 둘이 다 되돌아가면 실제 값에 가까운 쪽, 같으면 끝자리 짝수 (toPrecision 은 위로 반올림해 틀렸던 곳)', () => {
	assert.equal(B.formatFloat(Math.fround(2473356.25), 32), '2473356.2');
	assert.equal(B.formatFloat(Math.fround(376516.625), 32), '376516.62');
	assert.equal(B.formatFloat(-1388639381052724.25, 64), '-1.3886393810527242E15');
	assert.equal(B.formatFloat(5e-324, 64), '4.9E-324');
	assert.equal(B.formatFloat(Math.fround(1e-45), 32), '1.4E-45');
	assert.equal(B.formatFloat(0.1, 64), '0.1');
	assert.equal(B.formatFloat(Math.fround(0.1), 32), '0.1');
});

it('실수 바이트 BE·LE 가 Python struct 와 같다', () => {
	for (const [h, le] of Object.entries(PY.f64)) assert.equal(hex(B.encodeFloat(B.decodeFloat(Buffer.from(h, 'hex'), 'BE'), 64, 'LE')), le, h);
	for (const [h, le] of Object.entries(PY.f32)) if (le !== null) assert.equal(hex(B.encodeFloat(B.decodeFloat(Buffer.from(h, 'hex'), 'BE'), 32, 'LE')), le, h);
});

it('정수 8~64비트 부호 있음·없음, BE·LE 가 Java ByteBuffer·Python struct 와 같고 되읽으면 같은 값', () => {
	const java = Object.fromEntries(JAVA.filter((r) => r[0] === 'int').map((r) => [r[1], r[2]]));
	for (const [t, v] of C.ints) {
		const be = B.encodeInt(BigInt(v), t, 'BE');
		const le = B.encodeInt(BigInt(v), t, 'LE');
		assert.deepEqual([hex(be), hex(le)], PY.ints[`${t} ${v}`], `${t} ${v}`);
		assert.equal(hex(be), java[`${t} ${v} BE`], `${t} ${v} Java`);
		assert.equal(hex(le), java[`${t} ${v} LE`], `${t} ${v} Java`);
		assert.equal(B.decodeInt(le, !t.startsWith('u'), 'LE').toString(), v);
	}
});

it('문자열 → UTF-16BE·LE·UTF-8 바이트가 Java getBytes 와 같다 (서로게이트 쌍·NUL·BOM)', () => {
	for (const r of JAVA.filter((r) => r[0] === 'text')) {
		const s = Buffer.from(r[1], 'hex').toString('utf8');
		assert.equal([B.encodeText(s, 'utf-16be'), B.encodeText(s, 'utf-16le'), B.encodeText(s, 'utf-8')].map(hex).join(' '), r[2], s);
	}
	assert.throws(() => B.encodeText('한', 'iso-8859-1'), /ISO-8859-1/);
	assert.equal(hex(B.encodeText('é ÿ', 'iso-8859-1')), 'e920ff');
});

it("b'' 표기를 Python 이 eval 하면 원래 바이트, 작은따옴표만 있을 때 말고는 repr 과 같다", () => {
	C.byteArrays.forEach((b, i) => {
		assert.deepEqual(PY.eval[i], b);
		const ours = B.toPythonBytes(Uint8Array.from(b));
		// repr 은 ' 가 있고 " 가 없으면 b"'" 처럼 큰따옴표로 감싼다 — 우리는 늘 작은따옴표 + \' (같은 값)
		if (!(b.includes(0x27) && !b.includes(0x22))) assert.equal(ours, PY.repr[i]);
	});
});

it('Java byte[] 표기는 부호 있는 값, 다시 읽으면 같은 바이트', () => {
	const all = Uint8Array.from({ length: 256 }, (_, i) => i);
	const lit = B.toJavaArray(all);
	assert.match(lit, /^new byte\[\] \{0, 1, .* 127, -128, -127, .* -1\}$/);
	assert.deepEqual(B.parseByteArray(lit), all);
	assert.deepEqual(B.parseByteArray('private static final byte[] KEY = { (byte) 0xff, 0x7f, -1, 12 };'), Uint8Array.from([255, 127, 255, 12]));
});
