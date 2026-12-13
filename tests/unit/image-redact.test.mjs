// image-redact.ts: OCR 상자 → 민감정보 → 가릴 사각형. 상자와 글자는 모두 직접 만든 가상의 값
import { it } from 'vitest';
import assert from 'node:assert/strict';
import * as IR from '../../src/lib/image-redact.ts';
import { defaultKinds } from '../../src/lib/redact.ts';

// 가로로 놓인 글자 상자: 왼쪽 위 (x, y), 글자 하나 폭 cw, 높이 h
const piece = (text, x, y, cw = 10, h = 20, angle = 0) => {
	const w = [...text].reduce((a, ch) => a + IR.charWeight(ch) * cw, 0);
	return { text, score: 0.95, box: { cx: x + w / 2, cy: y + h / 2, w, h, angle } };
};
const opts = (custom = []) => ({ kinds: defaultKinds(), custom });
const inside = (outer, inner) => outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;

it('글자 폭: 한글은 영문·숫자보다 넓게, 공백은 좁게', () => {
	assert.equal(IR.charWeight('a'), 1);
	assert.equal(IR.charWeight('7'), 1);
	assert.ok(IR.charWeight('가') > 1.5);
	assert.ok(IR.charWeight(' ') < 1);
});

it('범위 비율: 앞부분·뒷부분·한글이 섞인 경우', () => {
	assert.deepEqual(IR.spanFraction('abcd', 0, 4), [0, 1]);
	assert.deepEqual(IR.spanFraction('abcd', 2, 4), [0.5, 1]);
	// "전화 0101" : 한글 두 자(1.75씩) + 공백(0.6) 뒤의 숫자 네 자
	const [f0, f1] = IR.spanFraction('전화 0101', 3, 7);
	assert.ok(Math.abs(f0 - 4.1 / 8.1) < 1e-9 && f1 === 1);
	assert.deepEqual(IR.spanFraction('', 0, 0), [0, 1]);
});

it('상자 자르기: 일부만 가리면 그 부분과 여유만, 전체면 상자 전체', () => {
	const b = { cx: 100, cy: 20, w: 200, h: 20, angle: 0 };
	const full = IR.sliceBox(b, 0, 1);
	assert.ok(full.x <= 0 && full.x + full.w >= 200 && full.y <= 10 && full.y + full.h >= 30);
	const right = IR.sliceBox(b, 0.5, 1);
	// 가운데(100)에서 글자 높이의 0.3배 앞부터
	assert.ok(Math.abs(right.x - (100 - 6)) < 1e-9);
	assert.ok(right.x + right.w <= 202 + 1e-9);
	assert.ok(right.y < 10 && right.y + right.h > 30);
});

it('상자 자르기: 정사각형에 가까운 상자는 방향을 믿을 수 없어 전체를 가림', () => {
	const sq = { cx: 50, cy: 50, w: 24, h: 20, angle: 0 };
	const r = IR.sliceBox(sq, 0.5, 1);
	assert.ok(r.x <= 38 && r.x + r.w >= 62);
});

it('상자 자르기: 기울어진 상자도 해당 부분을 감싼다', () => {
	const b = { cx: 100, cy: 100, w: 200, h: 20, angle: Math.PI / 6 };
	const r = IR.sliceBox(b, 0.75, 1);
	// 오른쪽 끝(상자 축 방향 +100)의 가운데 점이 들어 있어야
	const end = { x: 100 + 100 * Math.cos(Math.PI / 6), y: 100 + 100 * Math.sin(Math.PI / 6) };
	assert.ok(end.x >= r.x && end.x <= r.x + r.w + 3 && end.y >= r.y && end.y <= r.y + r.h + 3);
	// 왼쪽 끝은 들어 있지 않아야
	const start = { x: 100 - 100 * Math.cos(Math.PI / 6), y: 100 - 100 * Math.sin(Math.PI / 6) };
	assert.ok(!(start.x >= r.x && start.x <= r.x + r.w));
});

it('줄 묶기: 같은 높이의 상자는 왼쪽부터 공백으로, 줄은 줄바꿈으로', () => {
	const ps = [piece('world', 80, 10), piece('hello', 10, 12), piece('next', 10, 50)];
	const { text, spans } = IR.layout(ps);
	assert.equal(text, 'hello world\nnext');
	assert.deepEqual(
		spans.map((s) => [s.piece.text, s.line, s.start, s.end]),
		[
			['hello', 0, 0, 5],
			['world', 0, 6, 11],
			['next', 1, 12, 16]
		]
	);
});

it('찾기: 이메일·전화·IP 를 찾아 해당 상자 부분만 가린다', () => {
	const ps = [
		piece('담당자', 10, 10),
		piece('mail: dev.kim@sample-corp.co.kr', 70, 10),
		piece('연락처 010-1234-5678', 10, 50),
		piece('server 10.20.30.40 port 8080', 10, 90)
	];
	const hits = IR.findInImage(ps, opts(), 800, 200);
	assert.deepEqual(
		hits.map((h) => [h.kind, h.value]),
		[
			['email', 'dev.kim@sample-corp.co.kr'],
			['phone', '010-1234-5678'],
			['ipv4', '10.20.30.40']
		]
	);
	for (const h of hits) assert.equal(h.rects.length, 1);
	// 전화번호: "연락처 " 뒤부터. 한글 부분(10~62)은 거의 남긴다
	const phone = hits[1].rects[0];
	assert.ok(phone.x > 50 && phone.x < 70, `phone.x=${phone.x}`);
	// 숫자 부분은 모두 덮는다
	const digits = { x: 10 + (3 * 1.75 + 0.6) * 10, y: 50, w: 13 * 10, h: 20 };
	assert.ok(inside(phone, digits), JSON.stringify({ phone, digits }));
	// IP: "server " 뒤, " port 8080" 앞
	const ip = hits[2].rects[0];
	assert.ok(ip.x <= 10 + 7 * 10 && ip.x + ip.w >= 10 + 18 * 10, JSON.stringify(ip));
	assert.ok(ip.x + ip.w < 10 + 23 * 10, '8080 까지 덮지 않음');
});

it('찾기: 비밀번호 값은 이름은 두고 값만, 여러 상자에 걸치면 줄마다 하나로 합친다', () => {
	const ps = [piece('db.password', 10, 10), piece('=', 130, 10), piece('Tr0ub4dor', 150, 10), piece('&3x', 250, 10)];
	const hits = IR.findInImage(ps, opts(), 400, 100);
	const pw = hits.find((h) => h.kind === 'password');
	assert.ok(pw, JSON.stringify(hits));
	assert.equal(pw.rects.length, 1);
	assert.ok(pw.rects[0].x >= 140, '이름(db.password)은 덮지 않음');
});

it('찾기: 직접 넣은 말, 캔버스 밖으로 나가는 사각형은 잘라 낸다', () => {
	const ps = [piece('ACME-INTERNAL build', 0, 0)];
	const hits = IR.findInImage(ps, { kinds: new Set(['custom']), custom: ['ACME-INTERNAL'] }, 300, 15);
	assert.equal(hits.length, 1);
	const r = hits[0].rects[0];
	assert.ok(r.x >= 0 && r.y >= 0 && r.y + r.h <= 15 && Number.isInteger(r.x) && Number.isInteger(r.w));
	assert.equal(hits[0].label, '직접 넣은 말');
});

it('찾기: 아무것도 없으면 빈 목록, 꺼 둔 종류는 찾지 않음', () => {
	assert.deepEqual(IR.findInImage([piece('just some text', 0, 0)], opts(), 300, 30), []);
	const ps = [piece('ping 10.20.30.40', 0, 0)];
	const kinds = defaultKinds();
	kinds.delete('ipv4');
	assert.deepEqual(IR.findInImage(ps, { kinds, custom: [] }, 300, 30), []);
});

it('OCR 이 하이픈을 대시로 읽어도 찾는다 (글 속 위치는 그대로)', () => {
	assert.equal(IR.normalizeOcr('010–1234—5678 a−b'), '010-1234-5678 a-b');
	const hits = IR.findInImage([piece('phone 010–1234–5678', 0, 0)], opts(), 400, 30);
	assert.deepEqual(hits.map((h) => [h.kind, h.value]), [['phone', '010-1234-5678']]);
	assert.ok(hits[0].rects[0].x > 40, '앞의 phone 은 덮지 않음');
});

it('이미 덮였는지: 90% 이상 겹치면 덮인 것으로', () => {
	const b = { x: 10, y: 10, w: 100, h: 20 };
	assert.ok(IR.mostlyCovers({ x: 0, y: 0, w: 200, h: 50 }, b));
	assert.ok(IR.mostlyCovers({ x: 11, y: 10, w: 100, h: 20 }, b), '1px 어긋남');
	assert.ok(!IR.mostlyCovers({ x: 30, y: 10, w: 100, h: 20 }, b), '20% 빠짐');
	assert.ok(!IR.mostlyCovers({ x: 500, y: 500, w: 10, h: 10 }, b));
});
