import { it, beforeAll, afterAll } from 'vitest';
// pdf.ts 테스트: 만든 PDF 를 실제 qpdf(구조 검사·암호 확인)와 poppler(pdfinfo·pdftotext)로 연다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as P from '../../src/lib/pdf.ts';
const F = new URL('../fixtures/pdf/', import.meta.url).pathname;
const D = new URL('../.pdf-work/', import.meta.url).pathname;
const IMG = 'toolmini-pdfcheck';
const read = (f) => new Uint8Array(fs.readFileSync(F + f));
const run = (cmd) => execFileSync('docker', ['run', '--rm', '-v', `${D}:/w`, IMG, 'sh', '-c', cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

beforeAll(async () => {
	fs.mkdirSync(D, { recursive: true });
	execFileSync('docker', ['build', '-q', '-t', IMG, '-'], { input: 'FROM debian:trixie-slim\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends qpdf poppler-utils >/dev/null && rm -rf /var/lib/apt/lists/*\n', stdio: ['pipe', 'ignore', 'inherit'] });
	const src = new Map();
	for (const f of ['a.pdf', 'b.pdf', 'a-rot.pdf']) src.set(f, (await P.openPdf(read(f))).doc);
	src.set('locked', (await P.openPdf(read('a-locked.pdf'), 'pw-1234')).doc);
	src.set('img', await P.imageDoc(read('photo.jpg'), 'jpg', 'a4'));
	const pages = [
		{ src: 'b.pdf', index: 1, rotate: 0 },
		{ src: 'a-rot.pdf', index: 1, rotate: 90 },
		{ src: 'locked', index: 2, rotate: 0 },
		{ src: 'img', index: 0, rotate: 270 },
		{ src: 'a.pdf', index: 0, rotate: 0 }
	];
	fs.writeFileSync(D + 'merged.pdf', await P.buildPdf(pages, src, { title: '합친 문서' }));
	fs.writeFileSync(D + 'enc.pdf', await P.buildPdf(pages, src, { password: 'new-pw' }));
}, 600000);
afterAll(() => fs.rmSync(D, { recursive: true, force: true }));

it('합친 PDF: qpdf --check 통과, pdfinfo·pdftotext 로 쪽 순서·돌림·크기', () => {
	assert.match(run('qpdf --check /w/merged.pdf'), /No syntax or stream encoding errors found/);
	const info = run('pdfinfo -f 1 -l 9 /w/merged.pdf');
	assert.match(info, /^Pages:\s+5$/m);
	assert.match(info, /^Title:\s+합친 문서$/m);
	assert.deepEqual([...info.matchAll(/^Page +\d+ rot:\s+(\d+)/gm)].map((m) => +m[1]), [0, 180, 0, 270, 0]);
	assert.match(info, /^Page +1 size:\s+792 x 612/m);
	const text = [1, 2, 3, 4, 5].map((i) => run(`pdftotext -f ${i} -l ${i} /w/merged.pdf -`).trim());
	assert.deepEqual(text, ['B문서 2쪽', 'A문서 2쪽', 'A문서 3쪽', '', 'A문서 1쪽']);
	// 그림 쪽에는 그림이 하나
	assert.match(run('pdfimages -list -f 4 -l 4 /w/merged.pdf'), /\n\s*4\s+0\s+image\s+60\s+80\s/);
});

it('새 암호: qpdf 가 AES-256 으로 보고, 암호 없이는 못 열고 암호로는 열린다', () => {
	assert.match(run('qpdf --show-encryption --password=new-pw /w/enc.pdf'), /AESv3/);
	assert.throws(() => run('pdftotext /w/enc.pdf -'), /Incorrect password|Command failed/);
	assert.match(run('pdftotext -upw new-pw -f 1 -l 1 /w/enc.pdf -'), /B문서 2쪽/);
	assert.match(run('qpdf --check --password=new-pw /w/enc.pdf'), /No syntax or stream encoding errors found/);
});
