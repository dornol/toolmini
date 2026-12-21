import { it } from 'vitest';
// 여러 장 변환(image-convert.ts)을 Chromium·Firefox·WebKit 에서 돌리고 결과 파일을 Pillow 로 열어 본 결과
// (tests/fixtures/imageconv/results.json, make.sh·Docker 시험 imageconv 가 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';

const R = JSON.parse(fs.readFileSync(new URL('../fixtures/imageconv/results.json', import.meta.url), 'utf8'));
const B = ['chromium', 'firefox', 'webkit'];
const each = (fn) => B.forEach((b) => fn(R[b].cases, b));

it('세 브라우저 결과가 모두 고른 포맷·크기이고 Pillow 로 열린다 (AVIF 는 어디서도 캔버스로 못 만들어 오류로 알림)', () => {
	const FMT = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WEBP' };
	each((c, b) => {
		assert.deepEqual(R[b].supported, ['image/png', 'image/jpeg', 'image/webp'], b);
		for (const [id, x] of Object.entries(c)) {
			if (id.endsWith('avif') || id.includes('-avif-')) {
				assert.match(x.error, /AVIF 로 저장할 수 없습니다 \(image\/png 로 나옴\)/, `${b} ${id}`);
				continue;
			}
			assert.equal(x.format, FMT[x.asked], `${b} ${id}`);
			assert.deepEqual(x.size, x.reported, `${b} ${id}`);
			assert.equal(x.wrongType, false);
		}
	});
});

it('투명: PNG·WebP 는 알파 유지, JPG 는 투명한 곳이 고른 배경색', () => {
	each((c, b) => {
		assert.equal(c['alpha-png'].opaqueExact, true, b);
		assert.deepEqual(c['alpha-png'].alpha, [0, 128, 255], b);
		assert.deepEqual(c['alpha-webp'].alphaBands, [0, 128, 255], b);
		for (const id of ['alpha-jpg-white', 'alpha-jpg-red']) {
			assert.equal(c[id].transparentIsBg, true, `${b} ${id}`);
			assert.equal(c[id].opaqueKept, true, `${b} ${id}`);
		}
	});
});

it('품질: 높일수록 파일이 크고 화질(PSNR)이 좋다', () => {
	each((c, b) => {
		assert.ok(c['photo-jpg-10'].bytes < c['photo-jpg-50'].bytes && c['photo-jpg-50'].bytes < c['photo-jpg-90'].bytes, b);
		assert.ok(c['photo-jpg-10'].psnr < c['photo-jpg-90'].psnr && c['photo-jpg-90'].psnr >= 40, b);
		assert.ok(c['photo-webp-10'].bytes < c['photo-webp-90'].bytes && c['photo-webp-10'].psnr < c['photo-webp-90'].psnr, b);
	});
});

it('크기: 너비·높이·비율, EXIF 회전, 1px 줄무늬를 10% 로 줄여도 고른 회색', () => {
	each((c, b) => {
		assert.deepEqual(c['photo-width-100'].size, [100, 67], b);
		assert.deepEqual(c['photo-height-40'].size, [60, 40], b);
		// Orientation=6: 저장된 80×40 → 보이는 40×80, 왼쪽 위 표시가 오른쪽 위로
		assert.deepEqual([c['exif6-png'].size, c['exif6-png'].redCorner, c['exif6-png'].bitmap], [[40, 80], ['topRight'], [40, 80]], b);
		assert.deepEqual([c['exif6-half'].size, c['exif6-half'].redCorner], [[20, 40], ['topRight']], b);
		assert.ok(Math.abs(c['stripes-10'].meanGray - 128) <= 2 && c['stripes-10'].stdev < 3, b);
	});
});

it('16비트 회색·CMYK JPEG·GIF(첫 장)·BMP·ICO 를 읽는다', () => {
	each((c, b) => {
		assert.ok(Math.abs(c['gray16-png'].mean[0] - 124) <= 2, b);
		assert.deepEqual(c['cmyk-png'].mean, [255, 0, 0], b);
		assert.deepEqual(c['gif-png'].mean, [0, 0, 255], b);
		assert.deepEqual(c['bmp-png'].mean, [10, 200, 30], b);
		assert.deepEqual(c['ico-png'].mean, [200, 30, 30], b);
	});
});

it('크기 없는 SVG 는 viewBox 크기로, 찌그러지지 않게 (예전에는 Firefox 가 정사각형 viewBox 를 300×150 에 그려 원이 찌그러짐)', () => {
	each((c, b) => {
		assert.deepEqual([c['viewbox-none'].size, c['viewbox-none'].bitmap], [[200, 100], [200, 100]], b);
		assert.deepEqual(c['viewbox-width'].size, [400, 200], b);
		assert.deepEqual([c['square-none'].size, c['square-none'].circle, c['square-none'].bitmap], [[100, 100], [100, 100], [100, 100]], b);
		assert.deepEqual([c['square-width'].size, c['square-width'].circle], [[200, 200], [200, 200]], b);
		assert.deepEqual([c['sized-none'].size, c['sized-x2'].size], [[120, 60], [240, 120]], b);
		for (const id of ['viewbox-none', 'viewbox-width', 'sized-none', 'sized-x2']) assert.deepEqual([c[id].left, c[id].right], [[255, 0, 0], [0, 0, 255]], `${b} ${id}`);
	});
});
