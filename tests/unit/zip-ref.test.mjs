import { it } from 'vitest';
// zip.ts·epub.ts 를 실제 도구와 맞춘다 (tests/fixtures/zip/ref, run.sh·Docker 시험 zip 이 만듦):
// 우리가 쓴 zip·epub 을 UnZip 6·7-Zip·Python zipfile·Java ZipFile 이 오류 없이 같은 이름·내용·시각으로 읽고, epub 은 epubcheck 5.2.1 을 통과한다.
// 거꾸로 Info-ZIP·stdin 스트리밍·jar·7-Zip·Python(ZIP64·주석)이 만든 zip 을 우리 listEntries·readEntry 가 Python 과 같게 읽는다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { listEntries, readEntry } from '../../src/lib/zip.ts';
import { ZIPS } from '../fixtures/zip/gen.mjs';

const REF = new URL('../fixtures/zip/ref/', import.meta.url);
const PY = JSON.parse(fs.readFileSync(new URL('python.json', REF), 'utf8'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const want = (files) => files.map((f) => ({ name: f.name, sha256: sha(typeof f.data === 'string' ? Buffer.from(f.data) : f.data) }));

it('Python zipfile: testzip 통과, 이름·내용·DOS 시각, UTF-8 비트는 ASCII 아닌 이름에만', () => {
	for (const [zip, files] of Object.entries(ZIPS)) {
		const p = PY[zip];
		assert.equal(p.testzip, null, zip);
		assert.deepEqual(p.entries.map((e) => ({ name: e.name, sha256: e.sha256 })), want(files), zip);
		for (const e of p.entries) {
			assert.deepEqual(e.date, [2026, 12, 20, 13, 45, 58], `${zip} ${e.name}`);
			assert.equal(e.utf8, /[^\x00-\x7f]/.test(e.name), `${zip} ${e.name} UTF-8 비트`);
		}
	}
	// store 로 넣은 것·압축해서 더 커지는 것은 저장(0), 나머지는 deflate(8)
	const m = Object.fromEntries(PY['ascii.zip'].entries.map((e) => [e.name, e.method]));
	assert.deepEqual(m, { 'readme.txt': 8, 'src/main/App.java': 0, 'empty.txt': 0, 'random.bin': 0, 'stored.txt': 0 });
	for (const e of ['novel.epub', 'plain.epub', 'empty.epub', 'long.epub', 'bundle.zip']) assert.equal(PY[e].testzip, null, e);
});

it('Java ZipFile 이 같은 이름·크기·내용·시각으로 읽는다', () => {
	const rows = fs.readFileSync(new URL('java.tsv', REF), 'utf8').trim().split('\n').map((l) => l.split('\t'));
	assert.ok(!rows.some((r) => r[1] === 'ERROR'), rows.find((r) => r[1] === 'ERROR')?.join(' '));
	for (const [zip, files] of Object.entries(ZIPS)) {
		const mine = rows.filter((r) => r[0] === zip);
		assert.deepEqual(mine.map((r) => ({ name: r[1], sha256: r[6] })), want(files), zip);
		assert.ok(mine.every((r) => r[5] === '2026-12-20T13:45:58'), zip);
	}
});

it('UnZip 6.00 -t·7-Zip t 가 모든 zip·epub 을 오류 없이 검사하고 한글·이모지 이름을 그대로 보여 준다', () => {
	const t = fs.readFileSync(new URL('unzip.txt', REF), 'utf8');
	const blocks = t.split(/^== /m).filter(Boolean);
	assert.equal(blocks.length, 9);
	for (const b of blocks) {
		const name = b.split('\n')[0];
		assert.match(b, new RegExp(`No errors detected in compressed data of ${name.replace('.', '\\.')}`), name);
		assert.match(b, /Everything is Ok/, name);
	}
	assert.match(t, /보고서\/2026년 결산\.txt\n사진 😀\.bin\nnaïve café\.txt/);
});

it('epub 4권이 epubcheck 5.2.1 에서 오류·경고 0', () => {
	for (const b of ['novel', 'plain', 'empty', 'long']) {
		const r = JSON.parse(fs.readFileSync(new URL(`epubcheck-${b}.epub.json`, REF), 'utf8'));
		assert.deepEqual([r.nFatal, r.nError, r.nWarning, r.messages], [0, 0, 0, []], b);
	}
});

it('남의 도구가 만든 zip (디렉터리 항목·데이터 설명자·ZIP64·주석·UTF-8 이름)을 Python 과 같게 읽는다', async () => {
	const FP = JSON.parse(fs.readFileSync(new URL('foreign-python.json', REF), 'utf8'));
	assert.deepEqual(Object.keys(FP).sort(), ['7z.zip', 'infozip.zip', 'java.jar', 'python-zip64.zip', 'stream.zip']);
	for (const [file, p] of Object.entries(FP)) {
		const b = new Uint8Array(fs.readFileSync(new URL(`foreign/${file}`, REF)));
		const es = listEntries(b);
		assert.deepEqual(es.map((e) => e.name), p.entries.map((e) => e.name), file);
		for (const [i, e] of es.entries()) {
			const pe = p.entries[i];
			assert.equal(e.size, pe.size, `${file} ${e.name}`);
			assert.equal(e.crc.toString(16), pe.crc, `${file} ${e.name}`);
			assert.equal(e.dir, e.name.endsWith('/'), `${file} ${e.name}`);
			if (!e.dir) assert.equal(sha(await readEntry(b, e)), pe.sha256, `${file} ${e.name}`);
		}
	}
});
