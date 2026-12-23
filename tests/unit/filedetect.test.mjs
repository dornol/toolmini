import { it } from 'vitest';
// filedetect.ts: 홈에 넣은 파일 → 도구. 다른 시험의 실제 파일(keytool 키스토어·hwplib 문서·LibreOffice xlsx·javac class·Python gzip …)로 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { detectFile, fileKind, fileNote, looksText, HEAD_BYTES, TEXT_MAX } from '../../src/lib/filedetect.ts';
import { detect } from '../../src/lib/detect.ts';
import { cases } from '../fixtures/filedrop/cases.mjs';
import { tools } from '../../src/lib/tools.ts';

/** 홈 화면과 같은 순서: 파일째 넘기는 추천 + (글 파일이면) 글 추천, 같은 도구는 파일 쪽 */
export function homeCands(name, bytes) {
	const { kind, cands } = detectFile(name, bytes.subarray(0, HEAD_BYTES), bytes.length);
	const big = kind.text && bytes.length > TEXT_MAX;
	const text = kind.text && !big ? detect(new TextDecoder().decode(bytes)).filter((c) => !cands.some((x) => x.slug === c.slug)) : [];
	return { kind, all: [...cands, ...text.map((c) => ({ ...c, mode: 'text' }))].sort((a, b) => b.score - a.score) };
}
const key = (c) => (c ? `${c.mode === 'text' ? 'text:' : ''}${c.slug}#${c.target ?? ''}` : null);

it('사례마다 파일 종류와 맨 위 추천', async () => {
	const all = await cases();
	assert.ok(all.length >= 28);
	for (const c of all) {
		const { kind, all: cs } = homeCands(c.name, c.bytes);
		assert.equal(kind.kind, c.kind, c.id);
		if (c.label) assert.equal(kind.label, c.label, c.id);
		assert.equal(key(cs[0]), c.expect, c.id);
	}
});

it('추천한 도구·탭은 모두 있고, 그 페이지가 파일을 받는다', async () => {
	const slugs = new Set(tools.map((t) => t.slug));
	const seen = new Set();
	for (const c of await cases()) for (const x of detectFile(c.name, c.bytes.subarray(0, HEAD_BYTES), c.bytes.length).cands) seen.add(`${x.slug}#${x.target ?? ''}`);
	for (const s of seen) {
		const [slug, target] = s.split('#');
		assert.ok(slugs.has(slug), s);
		const page = fs.readFileSync(`src/routes/${slug}/+page.svelte`, 'utf8');
		assert.match(page, new RegExp(`onFileHandoff\\('${slug}'`), `${slug} 페이지에 onFileHandoff 가 없다`);
		if (target) assert.ok(page.includes(`'${target}'`), `${s}: 페이지에 '${target}' 가 없다`);
	}
	// 이미지·키스토어·gzip 의 여러 갈래를 다 봤다
	for (const s of ['image-edit#edit', 'image-edit#convert', 'image-edit#bg', 'ocr#', 'qr#read', 'ascii#art', 'pdf#', 'base64#file', 'base64#gzip', 'keystore#', 'x509#', 'gclog#', 'hash#', 'epub#view', 'dmp#', 'jar#', 'hwp#', 'csv#']) assert.ok(seen.has(s), s);
});

it('확장자보다 내용: 이름을 바꿔도 같은 도구, 이름이 거짓이면 내용대로', async () => {
	const all = await cases();
	const by = Object.fromEntries(all.map((c) => [c.id, c]));
	for (const id of ['pdf', 'hwp', 'hwpx', 'xlsx', 'jks', 'p12', 'dmp', 'epub', 'class']) {
		const c = by[id];
		for (const name of ['file', 'file.txt', 'file.png', 'file.zip']) assert.equal(fileKind(name, c.bytes.subarray(0, HEAD_BYTES)).kind, fileKind(c.name, c.bytes.subarray(0, HEAD_BYTES)).kind, `${id} as ${name}`);
	}
	// 같은 꼴(OLE·zip·DER) 안에서는 이름이 거든다
	const ole = by['ole-doc'].bytes;
	assert.equal(fileKind('a.hwp', ole).kind, 'hwp');
	assert.equal(fileKind('a.doc', ole).kind, 'ole');
	const zip = Uint8Array.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]);
	assert.equal(fileKind('a.zip', zip).kind, 'zip');
	assert.equal(fileKind('a.xlsx', zip).kind, 'xlsx');
	assert.equal(fileKind('a.docx', zip).kind, 'docx');
	assert.equal(fileKind('a.cbz', zip).kind, 'ebook');
	const der = by.der.bytes;
	assert.equal(fileKind('a.csr', der).label, 'CSR (DER)');
	assert.equal(fileKind('a.key', der).kind, 'derkey');
});

it('PKCS#7 묶음·CSR (openssl 이 만든 DER)', () => {
	const tmp = fs.mkdtempSync('/tmp/toolmini-fd-');
	try {
		execFileSync('openssl', ['crl2pkcs7', '-nocrl', '-certfile', 'tests/fixtures/keystore/ca.crt', '-outform', 'DER', '-out', `${tmp}/b.p7b`]);
		execFileSync('openssl', ['req', '-in', 'tests/fixtures/keystore/leaf.csr', '-outform', 'DER', '-out', `${tmp}/l.csr`]);
		const p7 = new Uint8Array(fs.readFileSync(`${tmp}/b.p7b`));
		assert.equal(fileKind('b.p7b', p7).label, 'PKCS#7 인증서 묶음 (DER)');
		assert.equal(detectFile('b.p7b', p7, p7.length).cands[0].slug, 'x509');
		const csr = new Uint8Array(fs.readFileSync(`${tmp}/l.csr`));
		assert.equal(fileKind('l.csr', csr).kind, 'der');
		assert.equal(detectFile('l.csr', csr, csr.length).cands[0].slug, 'x509');
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

it('글 파일: 크기 경계, gc 이름, 글/바이너리 가르기', () => {
	const t = new TextEncoder().encode('[0.010s][info][gc] Using G1\n');
	assert.deepEqual(detectFile('gc.log', t, TEXT_MAX).cands, []);
	assert.equal(detectFile('gc.log', t, TEXT_MAX + 1).cands[0].slug, 'gclog');
	assert.deepEqual(detectFile('app.log', t, TEXT_MAX + 1).cands, []);
	assert.equal(detectFile('big.csv', t, TEXT_MAX + 1).cands[0].slug, 'csv');
	// gzip: 이름에 gc 가 있을 때만 GC 로그가 먼저
	const gz = Uint8Array.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]);
	assert.equal(detectFile('app-gc.2.log.gz', gz, 10).cands[0].slug, 'gclog');
	assert.deepEqual(detectFile('access.log.gz', gz, 10).cands.map((c) => `${c.slug}#${c.target ?? ''}`).slice(0, 2), ['base64#gzip', 'gclog#']);
	assert.equal(looksText(new TextEncoder().encode('한글 UTF-8\r\n\tok')), true);
	assert.equal(looksText(Uint8Array.from([0xb0, 0xa1, 0xb3, 0xaa, 10])), true, 'CP949');
	assert.equal(looksText(Uint8Array.from([0x41, 0, 0x42])), false, 'NUL');
	assert.equal(looksText(Uint8Array.from({ length: 200 }, (_, i) => (i % 50 === 0 ? 1 : 0x41))), false, '제어 문자 2%');
	assert.equal(looksText(Uint8Array.from({ length: 200 }, (_, i) => (i === 0 ? 1 : 0x41))), true, '제어 문자 0.5%');
	// UTF-16 BOM 글은 NUL 이 섞여 바이너리로 본다 (도구들이 UTF-8 만 읽음)
	assert.equal(looksText(Uint8Array.from([0xff, 0xfe, 0x41, 0])), false);
});

it('도구가 없는 꼴은 까닭을 알린다', async () => {
	const by = Object.fromEntries((await cases()).map((c) => [c.id, c]));
	assert.match(fileNote(fileKind('heap.hprof', by.hprof.bytes)), /jmap -histo/);
	assert.match(fileNote(fileKind('old.doc', by['ole-doc'].bytes)), /DOCX·XLSX/);
	assert.equal(fileNote(fileKind('a.pdf', by.pdf.bytes)), undefined);
	// 빈 파일·내용 없는 글은 추천 없음
	assert.deepEqual(homeCands('empty.txt', new Uint8Array(0)).all, []);
});

it('그림: 종류마다 같은 추천 순서, 깨진 머리는 그림이 아니다', () => {
	const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
	const order = detectFile('a.png', png, 12).cands.map((c) => `${c.slug}#${c.target ?? ''}`);
	assert.deepEqual(order, ['image-edit#edit', 'ocr#', 'qr#read', 'image-edit#convert', 'image-edit#bg', 'ascii#art', 'pdf#', 'web#favicon', 'base64#file', 'hash#']);
	const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>');
	assert.deepEqual(detectFile('a.svg', svg, svg.length).cands.slice(0, 2).map((c) => `${c.slug}#${c.target ?? ''}`), ['image-edit#edit', 'web#svg']);
	const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8L');
	assert.equal(fileKind('x', webp).label, '그림 (WEBP)');
	assert.notEqual(fileKind('x.png', png.subarray(0, 4)).kind, 'image');
	assert.equal(fileKind('x.svg', new TextEncoder().encode('<!-- logo -->\n<svg viewBox="0 0 1 1"></svg>')).kind, 'svg');
	assert.equal(fileKind('x.xml', new TextEncoder().encode('<?xml version="1.0"?><root/>')).kind, 'text');
});

it('세 브라우저 저장본: 홈에 넣은 파일이 고른 도구에서 열린다 (make-browser.sh)', async () => {
	const { checkBrowsers, BROWSERS } = await import('../fixtures/filedrop/check.mjs');
	const all = await checkBrowsers('tests/fixtures/filedrop');
	assert.equal(all.length, 3);
	// 고장 낸 저장본은 잡는다
	const os = await import('node:os');
	const path = await import('node:path');
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-fd-'));
	try {
		const J = (b) => JSON.parse(fs.readFileSync(`tests/fixtures/filedrop/browser-${b}.json`, 'utf8'));
		const breaks = [
			(o) => o.cases.pdf['file:pdf#'].seen.pop(),
			(o) => (o.cases.png['file:ascii#art'].path = '/ascii/'),
			(o) => o.cases.jks.cands.reverse(),
			(o) => (o.afterReload = true),
			(o) => o.storage.session.push('toolmini-handoff'),
			(o) => (o.cases.hprof.note = null),
			(o) => (o.cases.svg.pasted = 0)
		];
		for (const [i, f] of breaks.entries()) {
			for (const b of BROWSERS) {
				const o = J(b);
				f(o);
				fs.writeFileSync(path.join(dir, `browser-${b}.json`), JSON.stringify(o));
			}
			await assert.rejects(() => checkBrowsers(dir), assert.AssertionError, `고장 ${i}`);
		}
		// 한 브라우저만 다른 것도
		for (const b of BROWSERS) fs.writeFileSync(path.join(dir, `browser-${b}.json`), JSON.stringify(J(b)));
		const w = J('webkit');
		w.cases.csv['file:csv#'].seen = [];
		fs.writeFileSync(path.join(dir, 'browser-webkit.json'), JSON.stringify(w));
		await assert.rejects(() => checkBrowsers(dir), assert.AssertionError);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it('넘길 때 type 을 내용대로 (WebKit 은 type 없는 SVG·그림을 못 그린다)', async () => {
	const { withMime } = await import('../../src/lib/filedetect.ts');
	const by = Object.fromEntries((await cases()).map((c) => [c.id, c]));
	const k = (c) => fileKind(c.name, c.bytes);
	const f = new File([by.svg.bytes], 'icon.svg');
	const g = withMime(f, k(by.svg));
	assert.equal(g.type, 'image/svg+xml');
	assert.equal(g.name, 'icon.svg');
	assert.deepEqual(new Uint8Array(await g.arrayBuffer()), by.svg.bytes);
	// 이름은 .png 인데 JPEG
	assert.equal(withMime(new File([by['jpg-as-png'].bytes], 'photo.png', { type: 'image/png' }), k(by['jpg-as-png'])).type, 'image/jpeg');
	// 이미 맞으면 그 파일 그대로, mime 을 모르는 꼴은 손대지 않음
	const p = new File([by.pdf.bytes], 'a.pdf', { type: 'application/pdf' });
	assert.equal(withMime(p, k(by.pdf)), p);
	const j = new File([by.jks.bytes], 'k.ks');
	assert.equal(withMime(j, k(by.jks)), j);
});
