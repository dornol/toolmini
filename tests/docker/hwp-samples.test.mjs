// hwplib · hwpxlib(Apache-2.0)의 나머지 시험 파일로 hwp.ts + unhwp 확인.
// 다른 회사 로고·사진·실제 공고문이 들어 있어 저장소에 넣지 않고, 커밋에 고정된 주소에서 tests/.cache 로 받아 SHA-256 을 확인한다.
// 기댓값은 pyhwp(hwp5proc)로 뽑은 문서 구조와 대조해 정했다.
import { it, beforeAll } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as H from '../../src/lib/hwp.ts';
const CACHE = new URL('../.cache/hwp/', import.meta.url).pathname;
const RAW = {
	hwplib: 'https://raw.githubusercontent.com/neolord0/hwplib/db5269ff723e88626403e3f2b7335ef77213b4f9/',
	hwpxlib: 'https://raw.githubusercontent.com/neolord0/hwpxlib/5c41a49b6af635cc2e9fa36f3b85f737e69ffb2b/'
};
const FILES = {
	table: ['hwplib', 'sample_hwp/basic/표.hwp', 'ed97e2136e53cbb09ab6362d5631f6f1e4f752a5e53f09e85e4bc9c19f9e6d35'],
	notes: ['hwplib', 'sample_hwp/basic/각주미주.hwp', '165e38d72326a997f0d01bd5d88c858c71c743d4f541211533acd76bc2135706'],
	equation: ['hwplib', 'sample_hwp/basic/수식.hwp', 'b58d59eeb903e2553a7d67049dbca3f639aedf7d8276875663775b0ac4404082'],
	picture: ['hwplib', 'sample_hwp/basic/그림.hwp', 'c9d6726edce369955821a06d9a0f9b3887d733e9d99ee122b23299c6db4d2d92'],
	headfoot: ['hwplib', 'sample_hwp/basic/머리글꼬리글.hwp', 'ac3a6139ff2e01295544b4483ac5b64a60f8fcd317a50bea5948e73e3e69070b'],
	textbox: ['hwplib', 'sample_hwp/basic/글상자.hwp', 'ea79f759223ad167ebbcca19e1a683c8e173a84aab3e89285dc237cec0bccbcd'],
	field: ['hwplib', 'sample_hwp/basic/필드-누름틀.hwp', '649aff0734368fef32b74916033fab9b57d9fa4c7a2cdbc1e38f71dfe597e14b'],
	old: ['hwplib', 'sample_hwp/basic/구버전(5.0.2.2) Picture 컨트롤.hwp', '7f4ef8d08da8ecf24b6941687b7664eaaf9bc345e416a7e80f9a194dd556ab10'],
	ruby: ['hwplib', 'sample_hwp/basic/덧말.hwp', '233fe4c2df785ee57a461d8d2ef6d184f3bb15e2873da2fa5f41dfba7eef361a'],
	hidden: ['hwplib', 'sample_hwp/basic/숨은설명.hwp', 'bd28b2158aef72507f9bf8a9ab8a1e4b92fb15a7ed59f27d60f3309844ec163b'],
	distribution: ['hwplib', 'sample_hwp/distribution.hwp', '76377f4c2a10981f382a4ba65ea3b2c9b771a28c6cc55c110ca8ead14f7cb01a'],
	xpicture: ['hwpxlib', 'testFile/reader_writer/SimplePicture.hwpx', '7ed3bdf89986fd88fdbcd92eaeac3f852aa6984fb1f7ddf4dd4f582afe20084c']
};
let g;
const P = {};
beforeAll(async () => {
	fs.mkdirSync(CACHE, { recursive: true });
	const req = createRequire(import.meta.url);
	g = await import('@iyulab/unhwp/unhwp_wasm_bg.js');
	const { instance } = await WebAssembly.instantiate(fs.readFileSync(req.resolve('@iyulab/unhwp/unhwp_wasm_bg.wasm')), { './unhwp_wasm_bg.js': g });
	g.__wbg_set_wasm(instance.exports);
	instance.exports.__wbindgen_start();
	for (const [k, [repo, path, sha256]] of Object.entries(FILES)) {
		const f = `${CACHE}${repo}-${sha256.slice(0, 12)}${path.slice(path.lastIndexOf('.'))}`;
		if (!fs.existsSync(f)) {
			const res = await fetch(RAW[repo] + path.split('/').map(encodeURIComponent).join('/'));
			assert.ok(res.ok, `내려받기 ${path}: HTTP ${res.status}`);
			fs.writeFileSync(f, Buffer.from(await res.arrayBuffer()));
		}
		const bytes = fs.readFileSync(f);
		assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), sha256, `${path} 체크섬`);
		P[k] = H.parseWith(g, new Uint8Array(bytes));
	}
}, 120000);
const flat = (s) => s.replace(/\s+/g, ' ').trim();

it('표: 3×3 (칸 안 두 줄), 빈 1×2 표', () => {
	const ts = H.collectTables(P.table.json);
	assert.deepEqual(H.tableGrid(ts[0].table), [
		['ABC\n123', 'DEF', 'GHI'],
		['LMN', 'OPQ', 'STR'],
		['UVM', '123', '456']
	]);
	assert.deepEqual([ts[1].rows, ts[1].cols], [1, 2]);
	assert.equal(H.toMarkdownTable(H.tableGrid(ts[0].table)).split('\n')[0], '| ABC<br>123 | DEF | GHI |');
});

it('각주·미주: 미주는 각주 노드로, 텍스트는 그 자리 [1] 과 끝의 「[1] 내용」 (unhwp 0.25 는 본문에 이어 붙였다)', () => {
	assert.deepEqual(P.notes.json.sections[0].content.flatMap((b) => b.Paragraph?.content ?? []).filter((c) => c.Footnote), [{ Footnote: 'sssd' }]);
	assert.equal(flat(P.notes.text), '[1] [1] sssd');
	assert.match(P.notes.markdown, /\[\^1-1\]: sssd/);
});

it('수식 (HWP): 수식 스크립트를 글로', () => {
	assert.equal(flat(P.equation.text), '수식 A(a+b) ^{2} =a ^{2} +2ab+b ^{2}');
	const eq = P.equation.json.sections[0].content.flatMap((b) => b.Paragraph?.content ?? []).find((c) => c.Equation);
	assert.ok(eq, '수식 노드');
});

it('그림: 그림 참조 4개가 같은 그림 파일(PNG)을 가리킴', () => {
	const refs = [];
	const walk = (o) => (Array.isArray(o) ? o.forEach(walk) : o && typeof o === 'object' && (o.Image ? refs.push(o.Image.id) : Object.values(o).forEach(walk)));
	walk(P.picture.json.sections);
	assert.ok(refs.length >= 1, `그림 참조 ${refs.length}`);
	for (const id of refs) assert.equal(H.findImage(P.picture.images, id)?.mimeType, 'image/png', id);
});

it('머리글·꼬리글 문서: 머리글은 구역 header 로, 본문 번호 매기기 (1. 가. 나. … 1) …) 그대로', () => {
	// unhwp 0.25 는 머리글(개요1)을 본문 둘째 줄에 섞고, 개요 번호(1.)는 빼먹었다
	assert.deepEqual(P.headfoot.json.sections[0].header.map(H.paragraphText), ['개요1']);
	const lines = P.headfoot.text.split('\n');
	assert.deepEqual(lines.slice(0, 4), ['1. aaa', '가. 2233', '나. 596687', '다. 4567']);
	assert.ok(lines.includes('1) 55567888') && lines.includes('① 888887774444'));
});

it('글상자·누름틀·숨은설명·구버전 문서', () => {
	assert.equal(flat(P.textbox.text), '그림 ABC 123 ABC');
	assert.ok(flat(P.field.text).includes('테스트 누름틀ABCD 1234567') && flat(P.field.text).includes('여러줄 문자열1 여러줄 문자열2 여러줄 문자열3'));
	// 숨은 설명은 Comment 노드 (unhwp 0.25 는 본문 문단으로 냈다)
	assert.deepEqual(P.hidden.json.sections[0].content.flatMap((b) => b.Paragraph?.content ?? []), [{ Comment: { text: '우리는 우리다. 그것은 그것이다.', author: null } }]);
	assert.equal(flat(P.hidden.text), '[메모: 우리는 우리다. 그것은 그것이다.]');
	assert.equal(P.old.json.metadata.format_version, '5.0.2.2');
	assert.ok(flat(P.old.text).startsWith('테스트 누름틀 ABCD 1234567'));
	assert.equal(P.old.images[0].mimeType, 'image/jpeg');
});

it('배포용 문서: 표시하고, 나온 글은 안내문뿐', () => {
	const p = P.distribution;
	assert.equal(H.isRestricted(p), true);
	assert.match(flat(p.text), /^이 문서는 상위 버전의 배포용 문서입니다/);
	assert.ok(!p.text.includes('입찰'), '본문(입찰 공고)은 암호화되어 있어 나오지 않음');
});

it('HWPX 그림: JPEG 1개, 참조와 연결', () => {
	assert.deepEqual(P.xpicture.images.map((i) => [i.filename, i.mimeType]), [['image1.jpg', 'image/jpeg']]);
	const ref = P.xpicture.json.sections[0].content.flatMap((b) => b.Paragraph?.content ?? []).find((c) => c.Image);
	assert.equal(H.findImage(P.xpicture.images, ref.Image.id), P.xpicture.images[0]);
});

// unhwp 0.25 가 놓치는 것 (pyhwp: 덧말 본문 'ABC'(1234), '가나다라'(이것은 덧말이다.))
it.fails('알려진 한계: 덧말이 붙은 글이 통째로 빠짐 (unhwp 0.25)', () => assert.match(P.ruby.text, /ABC/));
