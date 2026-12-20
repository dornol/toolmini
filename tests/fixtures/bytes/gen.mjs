// bytes.ts 시험 사례를 cases.json 으로 (고정 시드). make.sh 가 Java·Python 에 넣어 기준을 만든다
import fs from 'node:fs';

function rng(seed) {
	let s = BigInt(seed);
	return () => {
		s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
		return s;
	};
}

export function cases() {
	const r = rng(42);
	const f64 = ['0000000000000000', '8000000000000000', '0000000000000001', '000fffffffffffff', '0010000000000000', '7fefffffffffffff', '7ff0000000000000', 'fff0000000000000', '7ff8000000000000', '3ff0000000000000', '3fb999999999999a', '4415af1d78b58c40', '4416345785d8a000', '3f50624dd2f1a9fc', '3f4fffffffffffff', '416312cfffffffff', '416312d000000000', '44b52d02c7e14af6', '3e7ad7f29abcaf48'];
	for (let i = 0; i < 3000; i++) f64.push(r().toString(16).padStart(16, '0'));
	// 10의 거듭제곱 근처(소수 ↔ E 표기 경계, 자릿수 반올림)
	for (let e = -330; e <= 310; e += 7) for (const m of [1, 9.999999999999999, 1.0000000000000002, 5]) {
		const v = Number(`${m}e${e}`);
		if (Number.isFinite(v)) f64.push(Buffer.from(new Float64Array([v]).buffer).reverse().toString('hex'));
	}
	const f32 = ['00000000', '80000000', '00000001', '007fffff', '00800000', '7f7fffff', '7f800000', 'ff800000', '7fc00000', '3f800000', '3dcccccd', '4b189680', '4b18967f', '3a83126f', '3a83126e', '4cbebc20', '2edbe6ff'];
	for (let i = 0; i < 3000; i++) f32.push((r() >> 32n).toString(16).padStart(8, '0'));
	for (let e = -45; e <= 38; e++) for (const m of [1, 9.999999, 1.0000001, 3]) f32.push(Buffer.from(new Float32Array([Number(`${m}e${e}`)]).buffer).reverse().toString('hex'));
	const ints = [];
	for (const [t, bits, signed] of [['int8', 8, 1], ['uint8', 8, 0], ['int16', 16, 1], ['uint16', 16, 0], ['int32', 32, 1], ['uint32', 32, 0], ['int64', 64, 1], ['uint64', 64, 0]]) {
		const B = BigInt(bits);
		const [min, max] = signed ? [-(1n << (B - 1n)), (1n << (B - 1n)) - 1n] : [0n, (1n << B) - 1n];
		const vals = [min, max, 0n, 1n, signed ? -1n : 2n];
		for (let i = 0; i < 40; i++) vals.push(min + (r() % (max - min + 1n)));
		for (const v of vals) ints.push([t, v.toString()]);
	}
	const texts = ['hello', '안녕하세요', '😀 surrogate 𝄞', 'é café ÿ', '\u0000\u0001\u007f', 'A\u0301 결합', '\ufeffBOM'];
	const byteArrays = [[], [0], [255, 128, 127, 0, 1], [0x27, 0x22, 0x5c, 0x0a, 0x0d, 0x09, 0x7f, 0x20, 0x41], [0x27], [0x27, 0x22], Array.from({ length: 256 }, (_, i) => i)];
	return { f64, f32, ints, texts, byteArrays };
}

export function writeCases(file) {
	fs.writeFileSync(file, JSON.stringify(cases()) + '\n');
}
