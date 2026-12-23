import { it } from 'vitest';
// 테스트 이미지 생성 (imggen.ts·imgenc.ts). 정답: tests/fixtures/imagegen 의 make.sh 가 같은 파일을
// Pillow 12·ImageMagick 7·exiftool·rsvg-convert(ref.json), Java 8·21 ImageIO(ref-java*.json) 로 읽은 결과
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { cases, manifest } from '../fixtures/imagegen/gen.mjs';
import * as G from '../../src/lib/imggen.ts';
import * as E from '../../src/lib/imgenc.ts';

const FX = new URL('../fixtures/imagegen/', import.meta.url);
const J = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));
const SAVED = J('cases.json'), REF = J('ref.json'), JAVA8 = J('ref-java8.json'), JAVA21 = J('ref-java21.json');
const CS = cases();
const byId = Object.fromEntries(CS.map((c) => [c.id, c]));

it('같은 입력이면 같은 파일 (저장본의 sha256·길이와 같다)', () => {
	assert.deepEqual(manifest(CS), SAVED);
	assert.ok(CS.length >= 80);
	// 두 번 만들어도 같다 (난수는 시드에서만)
	assert.deepEqual(manifest(cases()), SAVED);
});

it('Pillow 가 읽은 형식·꼴·크기, 무손실은 픽셀 하나까지 같고 JPEG 는 PSNR 30 dB 이상', () => {
	const lossless = [];
	for (const c of SAVED) {
		const e = c.expect, r = REF[c.id];
		assert.ok(r, c.id);
		if (e.svg || e.odd) continue;
		assert.equal(r.error, undefined, `${c.id}: ${r.error}`);
		assert.deepEqual([r.format, r.mode, r.size], [e.format, e.mode, [e.w, e.h]], c.id);
		if (e.sizes) {
			assert.deepEqual(r.sizes, e.sizes, c.id);
			for (const s of e.sizes) assert.equal(r.pixels[String(s[0])], 'same', `${c.id} ${s[0]}`);
		} else if (e.dithered) {
			// 256색이 넘어 6×7×6 팔레트 + Bayer 디더링: 평균 차이 15 이하
			assert.ok(r.pixels.mae <= 15, `${c.id}: ${JSON.stringify(r.pixels)}`);
		} else if (e.lossy) {
			assert.ok(r.pixels.psnr >= 30 && r.pixels.mae <= 3, `${c.id}: ${JSON.stringify(r.pixels)}`);
		} else {
			assert.equal(r.pixels, 'same', `${c.id}: ${JSON.stringify(r.pixels)}`);
			lossless.push(c.id);
		}
		if (e.size) assert.equal(c.length, e.size, c.id);
		if (e.interlaced !== undefined) assert.equal(r.magick.interlace, e.interlaced ? 'PNG' : 'None', c.id);
	}
	assert.equal(lossless.length, 41);
	// 품질이 높을수록 원본에 가깝다
	const ps = ['jpg-q50-420', 'jpg-q90-444', 'jpg-q100'].map((id) => REF[id].pixels.psnr);
	assert.ok(ps[0] < ps[1] && ps[1] < ps[2], ps.join(' < '));
	assert.ok(REF['jpg-q100'].pixels.max <= 2);
});

it('ImageMagick·exiftool 도 같은 형식·크기, EXIF 방향 1~8 은 exif_transpose 하면 똑바로', () => {
	const MAGICK = { PNG: 'PNG', JPEG: 'JPEG', GIF: 'GIF', BMP: 'BMP3', WEBP: 'WEBP', ICO: 'PNG' };
	for (const c of SAVED) {
		const e = c.expect, r = REF[c.id];
		if (e.svg || e.odd) continue;
		assert.equal(r.magick.format, MAGICK[e.format], c.id);
		if (e.format !== 'ICO') assert.deepEqual([r.magick.w, r.magick.h], [e.w, e.h], c.id);
	}
	assert.equal(REF['jpg-cmyk'].magick.colorspace, 'CMYK');
	assert.equal(REF['png-gray16'].magick.depth, 16);
	for (let o = 1; o <= 8; o++) {
		for (const k of ['jpg', 'png']) {
			const r = REF[`exif-${o}-${k}`];
			assert.equal(r.orientation, o);
			assert.equal(r.exiftool.Orientation, o);
			// 5~8 은 가로세로가 바뀐 채 저장
			assert.deepEqual(r.size, o >= 5 ? [80, 120] : [120, 80]);
			if (k === 'png') assert.equal(r.upright, 'same', `${o} png`);
			else assert.ok(r.upright.psnr >= 30, `${o} jpg ${JSON.stringify(r.upright)}`);
		}
	}
});

it('정확한 파일 크기: 바이트 수가 맞고 덧붙여도 그림은 그대로', () => {
	const sized = SAVED.filter((c) => c.expect.size);
	assert.equal(sized.length, 10);
	for (const c of sized) {
		assert.equal(c.length, c.expect.size, c.id);
		assert.equal(fs.existsSync(new URL('ref.json', FX)) && REF[c.id].error, undefined);
	}
	// JPEG 주석 세그먼트가 여럿 필요한 크기 (65537 바이트 넘게 덧붙임)
	assert.ok(byId['size-jpeg-131075'].bytes.length === 131075);
});

it('SVG: rsvg-convert 로 그려지고 identicon SVG 는 PNG 와 픽셀이 같다', () => {
	for (const c of SAVED.filter((c) => c.expect.svg)) {
		const r = REF[c.id];
		assert.equal(r.xmllint, true, c.id);
		assert.deepEqual([r.rsvg.w, r.rsvg.h], [c.expect.w, c.expect.h], c.id);
		if (c.expect.same) assert.equal(r.pixels, 'same', c.id);
	}
});

it('특이한 파일: 안내에 적은 대로 Pillow·ImageMagick·Java 8·21 이 반응한다', () => {
	const odd = (id) => REF[`odd-${id}`];
	const name = (id) => byId[`odd-${id}`].file;
	assert.match(odd('bomb').error, /^DecompressionBombError: Image size \(400000000 pixels\)/);
	assert.match(odd('bomb').magick.error, /resources exhausted/);
	assert.deepEqual(JAVA21[name('bomb')], { w: 20000, h: 20000, type: 12 });
	assert.ok(byId['odd-bomb'].bytes.length < 400 * 1024);
	assert.deepEqual(JAVA8[name('cmyk')], { error: 'javax.imageio.IIOException', message: 'Unsupported Image Type' });
	assert.deepEqual(JAVA21[name('cmyk')], { w: 320, h: 240, type: 0 });
	assert.equal(odd('cmyk').mode, 'CMYK');
	assert.equal(odd('gray16').mode, 'I;16');
	assert.equal(JAVA21[name('gray16')].type, 11); // TYPE_USHORT_GRAY
	assert.equal(odd('animated').frames, 3);
	assert.deepEqual(JAVA21[name('animated')], { w: 160, h: 120, type: 12 });
	assert.deepEqual([odd('exif6').size, odd('exif6').orientation, JAVA21[name('exif6')].w], [[240, 360], 6, 240]);
	assert.match(odd('truncated').error, /image file is truncated/);
	assert.deepEqual(JAVA21[name('truncated')], { w: 320, h: 240, type: 5 });
	assert.match(odd('truncated-png').error, /image file is truncated/);
	assert.deepEqual(JAVA21[name('truncated-png')], { error: 'javax.imageio.IIOException', message: 'Error reading PNG image data' });
	for (const id of ['empty', 'text', 'svg']) {
		assert.match(odd(id).error, /^UnidentifiedImageError/, id);
		assert.deepEqual(JAVA8[name(id)], { result: null }, id);
		assert.deepEqual(JAVA21[name(id)], { result: null }, id);
	}
	assert.equal(odd('mismatch').format, 'JPEG');
	assert.equal(E.sniffImage(byId['odd-mismatch'].bytes), 'jpeg');
	assert.equal(odd('alpha').mode, 'RGBA');
	assert.equal(odd('interlaced').magick.interlace, 'PNG');
	// 이름: 한글 NFC 와 NFD 는 다른 바이트
	const odds = G.oddFiles();
	const ko = odds.find((f) => f.id === 'korean').name, nfd = odds.find((f) => f.id === 'nfd').name;
	assert.notEqual(nfd, '한글 파일 이름.png');
	assert.equal(nfd.normalize('NFC'), '한글 파일 이름.png');
	assert.ok(ko.includes(' ') && ko.includes('('));
	// 안내 글에 측정한 반응이 적혀 있다
	const note = (id) => odds.find((f) => f.id === id).note;
	assert.match(note('cmyk'), /Java 8 .*Unsupported Image Type.*Java 21 .*TYPE_CUSTOM/);
	assert.match(note('bomb'), /DecompressionBombError.*ImageMagick.*Java ImageIO 는 그대로/);
	assert.match(note('truncated'), /Java ImageIO 는 오류 없이/);
});

it('Java ImageIO: PNG·JPEG·GIF·BMP 는 Java 8·21 모두 같은 크기로 읽고, WebP·ICO·SVG 는 null', () => {
	for (const c of SAVED) {
		const e = c.expect;
		if (e.odd) continue;
		for (const J of [JAVA8, JAVA21]) {
			const r = J[c.file];
			if (e.svg || e.format === 'WEBP' || e.format === 'ICO') assert.deepEqual(r, { result: null }, c.file);
			else if (e.mode === 'CMYK') continue;
			else assert.deepEqual([r.w, r.h], [e.w, e.h], c.file);
		}
	}
	assert.equal(JAVA21['alpha-rgba.png'].type, 6); // TYPE_4BYTE_ABGR
	assert.equal(JAVA21['alpha-gray1.png'].type, 12); // TYPE_BYTE_BINARY
});

it('deflate·zlib: node zlib 로 풀면 원본 (빈 것·되풀이·난수·큰 것)', () => {
	const rnd = crypto.createHash('sha256');
	const make = (n, f) => Uint8Array.from({ length: n }, (_, i) => f(i));
	const inputs = [
		new Uint8Array(0),
		make(1, () => 7),
		make(300000, () => 0),
		make(70000, (i) => i % 251),
		make(100000, (i) => (i * 2654435761) >>> 24),
		make(40000, (i) => (i < 20000 ? i & 255 : (i * 7) & 3)),
		new Uint8Array(crypto.randomBytes(50000))
	];
	for (const b of inputs) {
		assert.deepEqual(new Uint8Array(zlib.inflateRawSync(E.deflateRaw(b))), b, `raw ${b.length}`);
		assert.deepEqual(new Uint8Array(zlib.inflateSync(E.zlib(b))), b, `zlib ${b.length}`);
	}
	void rnd;
	// 되풀이가 많으면 잘 준다
	assert.ok(E.deflateRaw(new Uint8Array(300000)).length < 2000);
});

it('정확한 크기를 못 맞추는 경우는 이유와 가장 작은 크기를 알려 준다', () => {
	const img = G.pattern({ kind: 'checker', w: 16, h: 16, seed: 's', cell: 4 });
	const natural = (f) => G.encode(img, f).length;
	for (const f of ['png', 'jpeg', 'gif', 'bmp', 'webp']) {
		const n = natural(f);
		assert.equal(G.encode(img, f, { padTo: n }).length, n, f);
		assert.throws(() => G.encode(img, f, { padTo: n - 1 }), (e) => e instanceof E.SizeError && e.min === n, f);
	}
	const png = natural('png'), jpg = natural('jpeg'), gif = natural('gif'), webp = natural('webp');
	assert.throws(() => G.encode(img, 'png', { padTo: png + 11 }), /12바이트/);
	assert.equal(G.encode(img, 'png', { padTo: png + 12 }).length, png + 12);
	assert.throws(() => G.encode(img, 'jpeg', { padTo: jpg + 3 }), /4바이트/);
	for (const d of [4, 5, 65537, 65538, 65540, 65541, 131074, 131078]) assert.equal(G.encode(img, 'jpeg', { padTo: jpg + d }).length, jpg + d, `jpeg +${d}`);
	assert.throws(() => G.encode(img, 'gif', { padTo: gif + 2 }), E.SizeError);
	assert.throws(() => G.encode(img, 'gif', { padTo: gif + 4 }), /\+3, \+5/);
	for (let d = 3; d < 800; d++) if (d !== 4) assert.equal(G.encode(img, 'gif', { padTo: gif + d }).length, gif + d, `gif +${d}`);
	assert.throws(() => G.encode(img, 'webp', { padTo: webp + 9 }), /짝수/);
	assert.throws(() => G.encode(img, 'webp', { padTo: webp + 6 }), E.SizeError);
	assert.equal(G.encode(img, 'webp', { padTo: webp + 8 }).length, webp + 8);
	assert.equal(G.encode(img, 'bmp', { padTo: natural('bmp') + 1 }).length, natural('bmp') + 1);
	assert.throws(() => G.encode(img, 'ico', { padTo: 1000 }), /ICO/);
	// 한도 −1·한도·+1 세트
	const set = G.limitSet(img, 'png', 5 * 1024 * 1024);
	assert.deepEqual(set.map((x) => x.bytes?.length), [5242879, 5242880, 5242881]);
	const tight = G.limitSet(img, 'png', png + 1);
	assert.deepEqual(tight.map((x) => [x.size, !!x.bytes]), [[png, true], [png + 1, false], [png + 2, false]]);
	assert.match(tight[1].error, /12바이트/);
	// 그림만으로 이미 크면 그렇게 말한다
	for (const f of ['png', 'jpeg', 'gif', 'webp', 'bmp']) assert.throws(() => G.encode(img, f, { padTo: 10 }), (e) => e instanceof E.SizeError && /그림만으로 .* 10 바이트로 만들 수 없습니다/.test(e.message), f);
});

it('크기 글 읽기: 파일 크기 (Spring·nginx 는 1MB = 1024²) 와 가로×세로', () => {
	const b = (s) => G.parseByteSize(s, true), d = (s) => G.parseByteSize(s, false);
	assert.deepEqual(['5MB', '5mb', '5 MB', '5m', '5M', '5MiB', '5120KB', '5242880', '5,242,880'].map(b), Array(9).fill(5242880));
	assert.deepEqual(['5MB', '5m', '5000KB', '5000000'].map(d), Array(4).fill(5000000));
	assert.equal(d('5MiB'), 5242880);
	assert.equal(b('1.5GB'), 1610612736);
	assert.equal(b('10KB'), 10240);
	assert.equal(b('1TB'), 1024 ** 4);
	assert.equal(b('0'), 0);
	for (const s of ['', 'MB', '5 MBs', '-1MB', '5XB', '1e3']) assert.equal(b(s), null, s);
	assert.deepEqual(G.parseDims('800x600'), { w: 800, h: 600 });
	for (const s of ['800×600', '800*600', ' 800 X 600 ', '800 600', '800,600']) assert.deepEqual(G.parseDims(s), { w: 800, h: 600 }, s);
	assert.equal(G.parseDims('800'), null);
	assert.equal(G.parseDims('800x'), null);
	assert.deepEqual(G.parseDimsList('320x240, 1280x720\n1920×1080; abc; 0x5'), { ok: [{ w: 320, h: 240 }, { w: 1280, h: 720 }, { w: 1920, h: 1080 }], bad: ['abc', '0x5'] });
	assert.equal(G.fmtBytes(5242880), '5,242,880 B (5.00 MiB)');
	assert.equal(G.fmtBytes(100), '100 B');
});

it('아바타: 머리글자 규칙, 배경색은 흰 글자와 대비 4.5:1 이상, identicon 은 좌우 대칭이고 이름마다 다르다', () => {
	const t = { 김민준: '민준', 이준: '이준', 남궁민수: '민수', 박: '박', 'John Smith': 'JS', 'john ronald reuel tolkien': 'JT', alice: 'A', 'dev.ops@example.com': 'DO', '  ': '?', '!!!': '?', 'Émile Zola': 'ÉZ', '홍 길동': '길동' };
	for (const [k, v] of Object.entries(t)) assert.equal(G.initials(k), v, k);
	const lum = (hex) => {
		const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
		return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
	};
	for (const c of G.AVATAR_COLORS) assert.ok(1.05 / (lum(c) + 0.05) >= 4.5, `${c} ${(1.05 / (lum(c) + 0.05)).toFixed(2)}`);
	assert.equal(G.avatarColor('김민준'), G.avatarColor('김민준'));
	assert.ok(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(G.avatarColor)).size >= 4);
	// 머리글자는 글자·숫자만, 배경색은 색 값만 (SVG 에 다른 것이 끼지 않는다)
	assert.match(G.avatarSvg('<script>', 64), />S<\/text>/);
	assert.throws(() => G.avatarSvg('a', 64, 'circle', '"/><script>'), /색/);
	assert.match(G.avatarSvg('김민준', 128, 'circle'), /rx="64".*>민준<\/text>/);
	assert.match(G.avatarSvg('a', 100, 'square'), /rx="0"/);
	const seen = new Set();
	for (const n of ['alice', 'bob', 'carol', 'dave', 'eve', 'frank']) {
		const { cells } = G.identiconCells(n);
		for (const row of cells) assert.deepEqual(row, [...row].reverse(), n);
		seen.add(JSON.stringify(cells));
	}
	assert.ok(seen.size >= 5);
	assert.deepEqual(G.identicon('alice', 40).data, G.identicon('alice', 40).data);
});

it('돌리기·뒤집기: 방향 1~8 을 저장한 뒤 뷰어처럼 돌리면 원래 그림, 서로 역', () => {
	const up = G.orientationUpright(1, 7, 5);
	const same = (a, b) => a.w === b.w && a.h === b.h && Buffer.compare(Buffer.from(a.data), Buffer.from(b.data)) === 0;
	for (let o = 1; o <= 8; o++) {
		const st = G.storeForOrientation(up, o);
		const shown = o === 1 ? st : G.transform(st, G.DISPLAY[o]);
		assert.ok(same(shown, up), `방향 ${o}`);
	}
	for (const f of ['flipH', 'flipV', 'rot180', 'transpose', 'transverse']) assert.ok(same(G.transform(G.transform(up, f), f), up), f);
	assert.ok(same(G.transform(G.transform(up, 'rotCW'), 'rotCCW'), up));
	assert.ok(same(G.transform(G.transform(up, 'rotCW'), 'rotCW'), G.transform(up, 'rot180')));
	assert.equal(G.ORIENT_LABEL.length, 9);
});

it('자리 표시 그림·글자·색', () => {
	assert.deepEqual(G.parseColor('#abc'), [170, 187, 204, 255]);
	assert.deepEqual(G.parseColor('11223380'), [17, 34, 51, 128]);
	assert.throws(() => G.parseColor('red'), /색/);
	assert.equal(G.toHex([1, 2, 3, 255]), '#010203');
	assert.deepEqual(G.unsupportedChars('Hello 한글 ×'), ['한', '글']);
	assert.deepEqual(G.textSize('800×600', 2), { w: (6 * 5 + 3 + 6) * 2 + 0, h: 10 });
	// 너무 작으면 글자는 빼고, 글자는 글자색 픽셀이 있다
	const tiny = G.placeholder({ w: 8, h: 8, bg: '#ffffff', fg: '#000000' });
	assert.ok(tiny.data.every((v, i) => (i % 4 === 3 ? v === 255 : v === 255)));
	const ph = G.placeholder({ ...G.DEFAULT_PLACEHOLDER, w: 200, h: 100 });
	assert.ok(ph.data.some((v, i) => i % 4 === 0 && v === 0x55));
	assert.throws(() => G.blank(0, 10), /정수/);
	assert.throws(() => G.blank(10000, 5000), /픽셀이 너무 많습니다/);
	// 무늬는 시드가 같으면 같고, 다르면 다르다
	for (const [k] of G.PATTERNS) {
		const a = G.pattern({ kind: k, w: 40, h: 30, seed: 'x' }), b = G.pattern({ kind: k, w: 40, h: 30, seed: 'x' }), c = G.pattern({ kind: k, w: 40, h: 30, seed: 'y' });
		assert.deepEqual(a.data, b.data, k);
		assert.notDeepEqual(a.data, c.data, k);
		assert.ok(a.data.every((v, i) => i % 4 !== 3 || v === 255), `${k} 불투명`);
	}
	// 색을 정하면 그 색들만 (바둑판)
	const ck = G.pattern({ kind: 'checker', w: 20, h: 20, seed: 'z', cell: 5, colors: ['#ff0000', '#0000ff'] });
	const colors = new Set();
	for (let i = 0; i < ck.data.length; i += 4) colors.add(ck.data.slice(i, i + 3).join(','));
	assert.deepEqual([...colors].sort(), ['0,0,255', '255,0,0']);
});

it('형식 알아보기 (첫 바이트)', () => {
	const img = G.blank(4, 4, [1, 2, 3, 255]);
	const want = { png: 'png', jpeg: 'jpeg', gif: 'gif', bmp: 'bmp', webp: 'webp', ico: 'ico' };
	for (const [f, s] of Object.entries(want)) assert.equal(E.sniffImage(G.encode(img, f)), s, f);
	assert.equal(E.sniffImage(new TextEncoder().encode('hello')), null);
	assert.equal(E.sniffImage(new Uint8Array(0)), null);
	assert.equal(E.sniffImage(new Uint8Array([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])), 'avif');
	assert.equal(E.sniffImage(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])), 'heic');
	assert.equal(E.sniffImage(new Uint8Array([0x49, 0x49, 0x2a, 0])), 'tiff');
});

it('세 브라우저 저장본: 화면에서 받은 파일이 node 와 바이트까지 같다 (make-browser.sh)', async () => {
	const { checkBrowsers, BROWSERS } = await import('../fixtures/imagegen/check.mjs');
	const c = checkBrowsers(new URL('.', FX).pathname);
	assert.equal(Object.keys(c.files).length, 18);
	// 고장 낸 저장본은 잡는다
	const os = await import('node:os');
	const path = await import('node:path');
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-imggen-'));
	try {
		const breaks = [(o) => (o.files.limit.length -= 1), (o) => (o.files['pattern-noise'].sha256 = '0'.repeat(64)), (o) => delete o.files.oddZip.entries['empty.jpg'], (o) => o.errors.push('x')];
		for (const [i, f] of breaks.entries()) {
			for (const b of BROWSERS) {
				const o = J(`browser-${b}.json`);
				f(o);
				fs.writeFileSync(path.join(dir, `browser-${b}.json`), JSON.stringify(o));
			}
			assert.throws(() => checkBrowsers(dir), assert.AssertionError, `고장 ${i}`);
		}
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
