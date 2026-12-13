import { it } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../../src/lib/pdf.ts';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

// tests/fixtures/pdf/make.sh: LibreOffice·qpdf·ImageMagick 이 만든 가상 문서와 pdfinfo 정답
const F = new URL('../fixtures/pdf/', import.meta.url).pathname;
const read = (f) => new Uint8Array(fs.readFileSync(F + f));
/** pdfinfo 출력 → { pages, sizes, rot } */
function info(f) {
	const t = fs.readFileSync(F + f, 'utf8');
	return {
		pages: +/^Pages:\s+(\d+)/m.exec(t)[1],
		sizes: [...t.matchAll(/^Page +\d+ size:\s+([\d.]+) x ([\d.]+)/gm)].map((m) => [+m[1], +m[2]]),
		rot: [...t.matchAll(/^Page +\d+ rot:\s+(\d+)/gm)].map((m) => +m[1])
	};
}
/** 다른 구현(pdf.js)으로 읽은 쪽마다 글·돌림·크기 */
async function look(bytes, password) {
	const task = getDocument({ data: bytes.slice(), password, verbosity: 0 });
	const d = await task.promise;
	const out = [];
	for (let i = 1; i <= d.numPages; i++) {
		const p = await d.getPage(i);
		const tc = await p.getTextContent();
		out.push({ text: tc.items.map((x) => x.str).join('').trim(), rotate: p.rotate, size: p.view.slice(2).map(Math.round) });
	}
	await task.destroy();
	return out;
}
const sources = async (...names) => new Map(await Promise.all(names.map(async (n) => [n, (await P.openPdf(read(n))).doc])));

it('열기: 쪽 수·크기·돌림이 pdfinfo 와 같다', async () => {
	for (const f of ['a', 'b', 'a-rot']) {
		const o = await P.openPdf(read(`${f}.pdf`));
		const want = info(`${f}.info.txt`);
		assert.equal(o.pages, want.pages, f);
		assert.deepEqual(o.rotations, want.rot, f);
		o.sizes.forEach(([w, h], i) => {
			assert.ok(Math.abs(w - want.sizes[i][0]) < 0.5 && Math.abs(h - want.sizes[i][1]) < 0.5, `${f} ${i}`);
		});
	}
});

it('암호: 없으면·틀리면 PdfPasswordError, 맞으면 열린다 (AES-256·RC4)', async () => {
	for (const f of ['a-locked.pdf', 'a-rc4.pdf']) {
		await assert.rejects(P.openPdf(read(f)), (e) => e instanceof P.PdfPasswordError && !e.wrong);
		await assert.rejects(P.openPdf(read(f), 'nope'), (e) => e instanceof P.PdfPasswordError && e.wrong);
		const o = await P.openPdf(read(f), 'pw-1234');
		assert.equal(o.pages, info('a-locked.info.txt').pages);
		// 풀어서 다시 저장하면 암호 없이 열리고 글이 그대로
		const out = await P.buildPdf([0, 1, 2].map((i) => ({ src: 'x', index: i, rotate: 0 })), new Map([['x', o.doc]]));
		assert.deepEqual((await look(out)).map((p) => p.text), ['A문서 1쪽', 'A문서 2쪽', 'A문서 3쪽']);
	}
	await assert.rejects(P.openPdf(read('dot.png')), /PDF 파일이 아닙니다/);
});

it('합치기·순서·돌리기·같은 쪽 두 번: pdf.js 로 읽어 확인', async () => {
	const src = await sources('a.pdf', 'b.pdf', 'a-rot.pdf');
	const pages = [
		{ src: 'b.pdf', index: 1, rotate: 0 },
		{ src: 'a.pdf', index: 0, rotate: 90 },
		{ src: 'a-rot.pdf', index: 1, rotate: 90 }, // 원래 90 + 90 = 180
		{ src: 'a.pdf', index: 2, rotate: 270 },
		{ src: 'b.pdf', index: 0, rotate: 0 },
		{ src: 'a.pdf', index: 0, rotate: 0 } // 같은 쪽을 한 번 더
	];
	const out = await P.buildPdf(pages, src, { title: '합친 문서' });
	const got = await look(out);
	assert.deepEqual(
		got.map((p) => [p.text, p.rotate]),
		[
			['B문서 2쪽', 0],
			['A문서 1쪽', 90],
			['A문서 2쪽', 180],
			['A문서 3쪽', 270],
			['B문서 1쪽', 0],
			['A문서 1쪽', 0]
		]
	);
	assert.deepEqual(got[0].size, [792, 612]);
	assert.deepEqual(got[1].size, [595, 842]);
	assert.equal((await P.openPdf(out)).doc.getTitle(), '합친 문서');
	// 공유 자원은 한 번만: 같은 원본 쪽을 여러 번 넣어도 크기가 원본들 합보다 훨씬 커지지 않는다
	assert.ok(out.length < read('a.pdf').length + read('b.pdf').length + read('a-rot.pdf').length, `${out.length}`);
});

it('결과에 암호 걸기', async () => {
	const src = await sources('b.pdf');
	const out = await P.buildPdf([{ src: 'b.pdf', index: 0, rotate: 0 }], src, { password: 'new-pw' });
	await assert.rejects(P.openPdf(out), P.PdfPasswordError);
	assert.equal((await P.openPdf(out, 'new-pw')).pages, 1);
	assert.deepEqual((await look(out, 'new-pw')).map((p) => p.text), ['B문서 1쪽']);
});

it('그림 → PDF: 그림 크기·용지에 맞추기', async () => {
	assert.equal(P.imageKind(read('dot.png')), 'png');
	assert.equal(P.imageKind(read('photo.jpg')), 'jpg');
	assert.equal(P.imageKind(read('a.pdf')), null);
	const own = await P.imageDoc(read('dot.png'), 'png', 'image');
	assert.deepEqual(own.getPage(0).getSize(), { width: 30, height: 22.5 }); // 40×30px @96dpi
	const a4 = await P.imageDoc(read('photo.jpg'), 'jpg', 'a4');
	const { width, height } = a4.getPage(0).getSize();
	assert.deepEqual([Math.round(width), Math.round(height)], [595, 842]);
	const wide = await P.imageDoc(read('dot.png'), 'png', 'letter');
	assert.deepEqual(Object.values(wide.getPage(0).getSize()), [792, 612]); // 가로 그림 → 가로 용지
	// 여러 장을 한 PDF 로
	const out = await P.buildPdf(
		[
			{ src: 'p', index: 0, rotate: 0 },
			{ src: 'j', index: 0, rotate: 0 }
		],
		new Map([
			['p', own],
			['j', a4]
		])
	);
	const got = await look(out);
	assert.deepEqual(
		got.map((p) => p.size),
		[
			[30, 23],
			[595, 842]
		]
	);
});

it('쪽 범위 읽기', () => {
	assert.deepEqual(P.parseRanges('1-3, 5, 8-', 9), [[0, 1, 2], [4], [7, 8]]);
	assert.deepEqual(P.parseRanges('3-끝; 2~1', 4), [
		[2, 3],
		[1, 0]
	]);
	assert.deepEqual(P.parseRanges('-2', 5), [[0, 1]]);
	assert.throws(() => P.parseRanges('0-2', 5), /1~5/);
	assert.throws(() => P.parseRanges('7', 5), /1~5/);
	assert.throws(() => P.parseRanges('a-b', 5), /읽지 못했습니다/);
	assert.throws(() => P.parseRanges(' ', 5), /적어 주세요/);
	assert.deepEqual(P.chunks(5, 2), [[0, 1], [2, 3], [4]]);
	assert.equal(P.rangeLabel([2, 3, 4]), '3-5');
	assert.equal(P.rangeLabel([4]), '5');
	assert.equal(P.rangeLabel([0, 4]), '1_5');
	assert.equal(P.outName('보고서.pdf', '-1-3'), '보고서-1-3.pdf');
});
