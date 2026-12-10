// ocr.ts 의 계산 부분 (모델 실행은 브라우저 시험에서): 크기·사각형·DB 후처리·CTC·띄어쓰기·줄 묶기·CER
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as O from '../../src/lib/ocr.ts';
import { KOREAN_DICT } from '../../src/lib/ocr-dict-ko.ts';
const t = (name, fn) => it(name, fn);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

t('검출 입력 크기: 32 의 배수, 긴 변 1920 이하, 짧은 변 64 이상', () => {
	assert.deepEqual(O.detSize(640, 480), { w: 640, h: 480, ratio: 1 });
	const big = O.detSize(4000, 3000);
	assert.ok(big.w <= 1920 && big.w % 32 === 0 && big.h % 32 === 0);
	const thin = O.detSize(800, 20);
	assert.ok(thin.h >= 64 && thin.h % 32 === 0);
});

t('사전: 11,945 글자 (한글 11,172 + 아스키 94 …), 공백은 사전 다음 칸', () => {
	assert.equal(KOREAN_DICT.length, 11945);
	assert.equal(KOREAN_DICT.filter((c) => c >= '가' && c <= '힣').length, 11172);
	assert.ok(!KOREAN_DICT.includes(' '));
	assert.ok(KOREAN_DICT.every((c) => [...c].length === 1));
});

t('최소 넓이 사각형: 기울어진 사각형의 각도·크기를 되찾음', () => {
	const r0 = { cx: 50, cy: 40, w: 80, h: 20, angle: 0.3 };
	const back = O.minAreaRect(O.rectCorners(r0));
	assert.ok(near(back.w, 80, 1e-6) && near(back.h, 20, 1e-6) && near(back.angle, 0.3, 1e-9) && near(back.cx, 50) && near(back.cy, 40));
	// 세로로 긴 것은 너비가 긴 쪽으로 바꿔서
	const v = O.minAreaRect(O.rectCorners({ cx: 0, cy: 0, w: 10, h: 60, angle: 0 }));
	assert.ok(near(v.w, 60) && near(v.h, 10) && near(Math.abs(v.angle), Math.PI / 2));
});

t('DB 후처리: 확률 지도의 글줄 두 개 → 영역 두 개 (넓혀서 원본 좌표로), 약한 점은 버림', () => {
	const w = 200, h = 60;
	const prob = new Float32Array(w * h);
	const fill = (x0, y0, x1, y1, v) => {
		for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) prob[y * w + x] = v;
	};
	fill(10, 10, 110, 20, 0.95);
	fill(20, 35, 180, 45, 0.9);
	fill(150, 5, 153, 8, 0.4); // 점수 낮음 → 버림
	const boxes = O.dbBoxes(prob, w, h, 0.5, 0.5, 400, 120).sort((a, b) => a.cy - b.cy);
	assert.equal(boxes.length, 2);
	// 원본 좌표 = 지도 / 0.5, unclip 으로 사방이 조금 넓어짐
	// 100×10 영역 → 사방으로 d = 넓이×1.5/둘레 = 1000×1.5/220 ≈ 6.82 넓힘 → 원본에서 ×2
	const d = (100 * 10 * 1.5) / (2 * 110);
	assert.ok(near(boxes[0].w, 2 * (100 + 2 * d), 1e-6) && near(boxes[0].h, 2 * (10 + 2 * d), 1e-6), JSON.stringify(boxes[0]));
	assert.ok(near(boxes[0].cy, 30, 1.5) && near(boxes[1].cy, 80, 1.5));
});

t('인식 입력: 높이 48, 최소 너비 320 으로 채움, BGR·[-1,1]', () => {
	assert.deepEqual(O.recWidth(100, 20), { w: 240, padded: 320 });
	assert.deepEqual(O.recWidth(1000, 20), { w: 2400, padded: 2400 });
	const rgba = new Uint8ClampedArray(2 * 48 * 4).fill(255);
	rgba[0] = 0; // 첫 화소 R=0
	const tns = O.recTensor(rgba, 2, 320);
	const plane = 48 * 320;
	assert.equal(tns.length, 3 * plane);
	assert.equal(tns[2 * plane], -1, 'R 은 셋째 채널');
	assert.equal(tns[0], 1);
	assert.equal(tns[5], 0, '남는 칸은 0');
});

const onehot = (seq, C) => {
	const p = new Float32Array(seq.length * C);
	seq.forEach((c, t) => (p[t * C + c] = 0.9));
	return p;
};
t('CTC: 빈칸·반복 빼기, 사전 다음 칸은 공백', () => {
	const dict = ['a', 'b', 'c'];
	const C = dict.length + 2;
	// a a _ a b _ (공백) c
	const r = O.ctcDecode(onehot([1, 1, 0, 1, 2, 0, 4, 3], C), 8, C, dict, false);
	assert.equal(r.text, 'aab c');
	assert.ok(near(r.score, 0.9, 1e-6));
});

t('띄어쓰기 보정: 한글 사이 시간 간격이 크면 공백, 좁으면 붙임', () => {
	const dict = ['가', '나', '다', '라', '1'];
	const C = dict.length + 2;
	// 가 _ 나 _ 다 _ _ _ _ 라 _ 1 : 다와 라 사이가 넓다
	const seq = [1, 0, 2, 0, 3, 0, 0, 0, 0, 4, 0, 5];
	assert.equal(O.ctcDecode(onehot(seq, C), seq.length, C, dict, true).text, '가나다 라1');
	assert.equal(O.ctcDecode(onehot(seq, C), seq.length, C, dict, false).text, '가나다라1');
});

t('줄 묶기: 세로로 겹치면 한 줄, 왼쪽부터; 들여쓰기 유지', () => {
	const P = (text, x, y, w, h = 20) => ({ text, score: 0.9, box: { cx: x + w / 2, cy: y + h / 2, w, h, angle: 0 } });
	const pieces = [P('world', 120, 12, 50), P('hello', 10, 10, 50), P('next line', 10, 50, 90), P('indented', 30, 90, 80)];
	assert.equal(O.assemble(pieces).text, 'hello world\nnext line\nindented');
	const kept = O.assemble(pieces, true).text.split('\n');
	assert.ok(kept[2].startsWith('  indented'), JSON.stringify(kept));
	assert.ok(/hello {2,}world/.test(kept[0]));
});

t('문자 오류율(CER)', () => {
	assert.equal(O.cer('안녕하세요', '안녕하세요'), 0);
	assert.equal(O.cer('abcd', 'abxd'), 0.25);
	assert.equal(O.cer('a  b', 'a b'), 0, '공백은 하나로');
	assert.equal(O.cer('', 'x'), 1);
});
