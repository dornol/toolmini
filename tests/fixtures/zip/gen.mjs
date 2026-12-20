// zip.ts·epub.ts 가 만든 zip·epub 을 <dir> 에 쓴다 (vitest 안에서 부름). files.json: 파일마다 항목 이름·SHA-256
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { writeZip } from '../../../src/lib/zip.ts';
import { buildEpub, split, bundle } from '../../../src/lib/epub.ts';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const DATE = new Date(2026, 11, 20, 13, 45, 58); // 현지 시각 2026-12-20 13:45:58 (DOS 시각은 2초 단위)

function rand(n, seed) {
	const b = new Uint8Array(n);
	let s = seed;
	for (let i = 0; i < n; i++) b[i] = (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
	return b;
}

function png(w, h) {
	const raw = Buffer.alloc((w * 3 + 1) * h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([x * 4, y * 4, 128], y * (w * 3 + 1) + 1 + x * 3);
	const chunk = (t, d) => {
		const b = Buffer.alloc(12 + d.length);
		b.writeUInt32BE(d.length, 0);
		b.write(t, 4);
		d.copy(b, 8);
		b.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(t), d])) >>> 0, 8 + d.length);
		return b;
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	return new Uint8Array(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

export const ZIPS = {
	'ascii.zip': [
		{ name: 'readme.txt', data: 'hello zip\n'.repeat(50) },
		{ name: 'src/main/App.java', data: 'class App { public static void main(String[] a) { System.out.println("hi"); } }\n' },
		{ name: 'empty.txt', data: '' },
		{ name: 'random.bin', data: rand(4096, 7) },
		{ name: 'stored.txt', data: 'not compressed on purpose\n'.repeat(20), store: true }
	],
	'korean.zip': [
		{ name: '보고서/2026년 결산.txt', data: '매출 1,234원\n'.repeat(100) },
		{ name: '사진 😀.bin', data: rand(1000, 3) },
		{ name: 'naïve café.txt', data: 'é' }
	],
	'big.zip': [
		{ name: 'big.log', data: Array.from({ length: 40000 }, (_, i) => `2026-12-20 INFO line ${i} ${'x'.repeat(i % 50)}`).join('\n') },
		{ name: 'noise.bin', data: rand(300000, 11) }
	],
	'many.zip': Array.from({ length: 300 }, (_, i) => ({ name: `d${i % 7}/f${i}.txt`, data: `file ${i}\n` }))
};

const NOVEL = ['제1장 시작', '', '첫 문단입니다. "따옴표" & <꺾쇠> 도 있습니다.', '', '둘째 문단.', '', '제2장 다음', '', '본문 😀', '', '제3장 끝', '', '마지막.'].join('\n');

export async function writeGen(dir) {
	fs.mkdirSync(dir, { recursive: true });
	const meta = {};
	for (const [name, files] of Object.entries(ZIPS)) {
		const z = await writeZip(files, DATE);
		fs.writeFileSync(path.join(dir, name), z);
		meta[name] = files.map((f) => ({ name: f.name, sha256: sha(typeof f.data === 'string' ? Buffer.from(f.data) : f.data) }));
	}
	const { chapters } = split(NOVEL, { mode: 'auto' });
	const common = { blank: 'keep', join: false, id: 'urn:uuid:00000000-0000-4000-8000-000000000001', modified: new Date('2026-12-20T00:00:00Z') };
	const books = {
		'novel.epub': await buildEpub(chapters, { ...common, title: '시험 & <책> "제목"', author: '아무개', indent: true, cover: { data: png(60, 90), type: 'image/png' } }),
		'plain.epub': await buildEpub(chapters, { ...common, title: 'Plain', lang: 'en', indent: false }),
		'empty.epub': await buildEpub([], { ...common, title: '', indent: false }),
		'long.epub': await buildEpub(Array.from({ length: 40 }, (_, i) => ({ title: `${i + 1}화`, lines: Array.from({ length: 30 }, (_, k) => `문단 ${k} — ${'가나다 '.repeat(20)}`), heading: true })), { ...common, title: '긴 책', indent: true, blank: 'drop', join: true })
	};
	for (const [n, b] of Object.entries(books)) fs.writeFileSync(path.join(dir, n), b);
	fs.writeFileSync(path.join(dir, 'bundle.zip'), await bundle([{ title: '하나.epub', data: books['plain.epub'] }, { title: '둘.epub', data: books['novel.epub'] }]));
	fs.writeFileSync(path.join(dir, 'files.json'), JSON.stringify(meta, null, 1) + '\n');
}
