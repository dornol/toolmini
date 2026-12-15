import { it } from 'vitest';
// epub.ts (txt → EPUB) 와 zip.ts 의 writeZip 단위 테스트. 소설 글은 시험용으로 지어낸 것.
// 만든 epub 은 우리 zip 읽기 말고도 Python zipfile(CRC 검사)·xml.etree(엄격한 XML 파싱)로 따로 확인한다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as E from '../../src/lib/epub.ts';
import { writeZip, listEntries, readText, readEntry, crc32 } from '../../src/lib/zip.ts';

const NOVEL = `시험용 소설
지은이: 아무개

제 1 화 시작
  첫 문단입니다.
둘째 줄 & <꺾쇠> "따옴표"


3장의 종이가 놓여 있었다.

제2화 - 두 번째
본문 둘.

외전 1
덤 이야기.
`;

const py = (() => {
	try {
		execFileSync('python3', ['-c', 'import zipfile, xml.etree.ElementTree'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
})();

it('crc32 는 알려진 값과 같다', () => {
	assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
	assert.equal(crc32(new Uint8Array()), 0);
});

it('writeZip 으로 만든 zip 을 다시 읽으면 같은 내용 (저장·압축 둘 다)', async () => {
	const big = '가나다라마바사 '.repeat(2000);
	const z = await writeZip([
		{ name: 'a.txt', data: 'hello', store: true },
		{ name: '한글/b.txt', data: big },
		{ name: 'empty', data: '' }
	]);
	const es = listEntries(z);
	assert.deepEqual(es.map((e) => [e.name, e.method]), [['a.txt', 0], ['한글/b.txt', 8], ['empty', 0]]);
	assert.equal(await readText(z, es[0]), 'hello');
	assert.equal(await readText(z, es[1]), big);
	assert.equal((await readEntry(z, es[2])).length, 0);
	assert.ok(z.length < big.length / 3, '압축됨');
});

it('장 나누기 자동: 「제 1 화」 방식을 고르고 외전도 장으로, 본문 속 「3장의」 는 제목이 아님', () => {
	const r = E.split(NOVEL, { mode: 'auto' });
	assert.equal(r.used, 'ko');
	assert.deepEqual(r.chapters.map((c) => [c.title, c.heading]), [
		['앞부분', false],
		['제 1 화 시작', true],
		['제2화 - 두 번째', true],
		['외전 1', true]
	]);
	assert.ok(r.chapters[1].lines.includes('3장의 종이가 놓여 있었다.'));
	assert.equal(r.chapters[1].lines[0], '  첫 문단입니다.');
	assert.equal(r.chapters[1].lines.at(-1), '3장의 종이가 놓여 있었다.', '끝 빈 줄 정리');
});

it('여러 제목 방식을 알아본다', () => {
	const cases = [
		['Chapter 1\na\nChapter 2\nb\nCH.3 end\nc', 'en', 3],
		['<1>\na\n<2>\nb\n【에필로그】\nc', 'bracket', 3],
		['# 하나\na\n## 둘\nb', 'md', 2],
		['1\na\n2\nb\n3\nc', 'num', 3],
		['제일장\na\n제이장\nb', 'ko', 2]
	];
	for (const [text, id, n] of cases) {
		const r = E.split(text, { mode: 'auto' });
		assert.equal(r.used, id, text);
		assert.equal(r.chapters.filter((c) => c.heading).length, n, text);
	}
	// 숫자만 있는 줄이 커지지 않으면 장 번호가 아니다
	assert.equal(E.split('5\na\n1\nb\n3\nc\n2', { mode: 'auto' }).used, null);
	// 「#」 제목 글자는 뺀다
	assert.equal(E.split('# 하나\na\n# 둘', { mode: 'md' }).chapters[0].title, '하나');
});

it('직접 정규식·잘못된 정규식·나누지 않기', () => {
	const r = E.split('=== 하나 ===\na\n=== 둘 ===\nb', { mode: 'custom', custom: '^=== .+ ===$' });
	assert.equal(r.used, 'custom');
	assert.deepEqual(r.chapters.map((c) => c.title), ['=== 하나 ===', '=== 둘 ===']);
	const bad = E.split('a', { mode: 'custom', custom: '(' });
	assert.match(bad.error, /정규식 오류/);
	const none = E.split(NOVEL, { mode: 'none' });
	assert.equal(none.used, null);
	assert.equal(none.chapters.length, 1);
	assert.equal(none.chapters[0].title, '본문');
});

it('제목 줄이 없는 긴 글은 빈 줄 경계에서 크기로 나눈다', () => {
	const para = '가'.repeat(99);
	const text = Array.from({ length: 100 }, () => `${para}\n`).join('\n');
	const r = E.split(text, { mode: 'auto', partChars: 2000 });
	assert.equal(r.used, null);
	assert.ok(r.chapters.length === 5, String(r.chapters.length));
	assert.deepEqual(r.chapters.slice(0, 2).map((c) => c.title), ['1', '2']);
	const total = r.chapters.flatMap((c) => c.lines).filter((l) => l).length;
	assert.equal(total, 100, '잃은 문단 없음');
	for (const c of r.chapters) assert.ok(c.lines[0].trim() && c.lines.at(-1).trim());
});

it('문단: 빈 줄 유지·삭제, 강제 줄 바꿈 이어 붙이기', () => {
	const lines = ['  가나', '다라', '', '', '', '마바', ''];
	assert.deepEqual(E.paragraphs(lines, { blank: 'keep', join: false }), ['가나', '다라', '', '마바']);
	assert.deepEqual(E.paragraphs(lines, { blank: 'drop', join: false }), ['가나', '다라', '마바']);
	assert.deepEqual(E.paragraphs(lines, { blank: 'drop', join: true }), ['가나 다라', '마바']);
});

it('인코딩: UTF-8·BOM·CP949 바이트를 글로', () => {
	assert.deepEqual(E.decode(new TextEncoder().encode('안녕')), { text: '안녕', encoding: 'UTF-8' });
	assert.equal(E.decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])).encoding, 'UTF-8 (BOM)');
	// 「안녕」 의 EUC-KR 바이트 (Node 의 ICU euc-kr 로도 읽히는 기본 완성형)
	const r = E.decode(new Uint8Array([0xbe, 0xc8, 0xb3, 0xe7]));
	assert.equal(r.encoding, 'CP949 (EUC-KR)');
	assert.equal(r.text, '안녕');
});

it('파일 이름에서 제목 짐작', () => {
	assert.equal(E.guessTitle('별빛 정원 1-300화 완결.txt'), '별빛 정원');
	assert.equal(E.guessTitle('my_book (완).txt'), 'my book');
	assert.equal(E.guessTitle('그냥제목.TXT'), '그냥제목');
});

it('esc: XML 특수 문자와 쓸 수 없는 제어 문자', () => {
	assert.equal(E.esc('a&b<c>"d"\x01\x0b\ud800e😀'), 'a&amp;b&lt;c&gt;&quot;d&quot;e😀');
});

it('buildEpub: mimetype 가 맨 앞·무압축, 차례·스파인·표지가 맞고 XML 이 잘 짜여 있다', async () => {
	const { chapters } = E.split(NOVEL, { mode: 'auto' });
	const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
	const book = await E.buildEpub(chapters, {
		title: '시험 & 책',
		author: '아무개',
		blank: 'keep',
		join: false,
		indent: true,
		cover: { data: png, type: 'image/png' },
		id: 'urn:uuid:00000000-0000-4000-8000-000000000000',
		modified: new Date('2026-12-15T01:02:03.456Z')
	});
	// OCF: 첫 항목 mimetype, 저장 방식, 확장 필드 없음 → 38 바이트째부터 그대로 보인다
	assert.equal(new TextDecoder().decode(book.subarray(30, 38)), 'mimetype');
	assert.equal(new TextDecoder().decode(book.subarray(38, 58)), 'application/epub+zip');
	const es = listEntries(book);
	assert.equal(es[0].method, 0);
	const names = es.map((e) => e.name);
	const get = (n) => readText(book, es[names.indexOf(n)]);
	assert.deepEqual(names, [
		'mimetype',
		'META-INF/container.xml',
		'OEBPS/content.opf',
		'OEBPS/nav.xhtml',
		'OEBPS/toc.ncx',
		'OEBPS/style.css',
		'OEBPS/images/cover.png',
		'OEBPS/text/cover.xhtml',
		'OEBPS/text/c0001.xhtml',
		'OEBPS/text/c0002.xhtml',
		'OEBPS/text/c0003.xhtml',
		'OEBPS/text/c0004.xhtml'
	]);
	const opf = await get('OEBPS/content.opf');
	assert.match(opf, /<dc:title>시험 &amp; 책<\/dc:title>/);
	assert.match(opf, /<dc:creator>아무개<\/dc:creator>/);
	assert.match(opf, /<meta property="dcterms:modified">2026-12-15T01:02:03Z<\/meta>/);
	assert.match(opf, /properties="cover-image"/);
	assert.match(opf, /<spine toc="ncx">\n<itemref idref="cover"\/>\n<itemref idref="c0001"\/>/);
	const nav = await get('OEBPS/nav.xhtml');
	assert.match(nav, /<a href="text\/c0002.xhtml">제 1 화 시작<\/a>/);
	const c2 = await get('OEBPS/text/c0002.xhtml');
	assert.match(c2, /<h2>제 1 화 시작<\/h2>/);
	assert.match(c2, /<p>둘째 줄 &amp; &lt;꺾쇠&gt; &quot;따옴표&quot;<\/p>\n<p class="blank">&#160;<\/p>\n<p>3장의/);
	assert.doesNotMatch(await get('OEBPS/text/c0001.xhtml'), /<h2>/, '앞부분은 제목 줄 없음');
	assert.match(await get('OEBPS/style.css'), /text-indent: 1em/);

	if (!py) return;
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epub-'));
	const file = path.join(dir, 'book.epub');
	fs.writeFileSync(file, book);
	// 다른 구현으로: CRC·압축 확인, 모든 XML 엄격 파싱, manifest·spine·nav·ncx 참조가 실제 파일을 가리키는지
	const script = String.raw`
import sys, zipfile, posixpath, xml.etree.ElementTree as ET
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
assert z.infolist()[0].filename == 'mimetype' and z.infolist()[0].compress_type == zipfile.ZIP_STORED
names = set(z.namelist())
docs = {n: ET.fromstring(z.read(n)) for n in names if n.endswith(('.xml', '.opf', '.ncx', '.xhtml'))}
O = '{http://www.idpf.org/2007/opf}'
opf = docs['OEBPS/content.opf']
items = {i.get('id'): i.get('href') for i in opf.iter(O + 'item')}
for h in items.values(): assert 'OEBPS/' + h in names, h
for r in opf.iter(O + 'itemref'): assert r.get('idref') in items
X = '{http://www.w3.org/1999/xhtml}'
for a in docs['OEBPS/nav.xhtml'].iter(X + 'a'): assert 'OEBPS/' + a.get('href') in names
for c in docs['OEBPS/toc.ncx'].iter('{http://www.daisy.org/z3986/2005/ncx/}content'): assert 'OEBPS/' + c.get('src') in names
for n, d in docs.items():
    for i in d.iter(X + 'img'): assert posixpath.normpath(posixpath.join(posixpath.dirname(n), i.get('src'))) in names
print(len(docs))
`;
	const out = execFileSync('python3', ['-I', '-c', script, file], { encoding: 'utf8' });
	assert.equal(out.trim(), '9');
	fs.rmSync(dir, { recursive: true });
});

it('표지 형식이 아니면 알려 준다, 장이 없어도 책은 만든다', async () => {
	await assert.rejects(E.buildEpub([], { title: 't', blank: 'keep', join: false, indent: false, cover: { data: new Uint8Array(1), type: 'image/bmp' } }), /JPG·PNG/);
	const b = await E.buildEpub([], { title: '', blank: 'keep', join: false, indent: false });
	assert.ok(listEntries(b).some((e) => e.name === 'OEBPS/text/c0001.xhtml'));
});

it('보안 컨텍스트가 아니어도(http://내부 IP, crypto.randomUUID 없음) 식별자를 만든다', async () => {
	Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
	try {
		const b = await E.buildEpub([], { title: 't', blank: 'keep', join: false, indent: false });
		const es = listEntries(b);
		const opf = await readText(b, es.find((e) => e.name === 'OEBPS/content.opf'));
		assert.match(opf, /<dc:identifier id="bookid">urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}<\/dc:identifier>/);
	} finally {
		delete crypto.randomUUID;
	}
	assert.equal(typeof crypto.randomUUID, 'function');
});

it('여러 권: 파일 이름 정리, 겹치는 이름에 번호, zip 하나로 묶기', async () => {
	assert.equal(E.safeName(' a/b:c*?  d '), 'a_b_c__ d');
	assert.equal(E.safeName('...'), '제목 없음');
	assert.equal([...E.safeName('가'.repeat(300))].length, 100);
	assert.deepEqual(E.uniqueNames(['책', '책', 'Book', 'book', '책 (2)']), ['책.epub', '책 (2).epub', 'Book.epub', 'book (2).epub', '책 (2) (2).epub']);
	const opts = { blank: 'keep', join: false, indent: false };
	const a = await E.buildEpub(E.split('제1화\n가', { mode: 'auto' }).chapters, { ...opts, title: '하나' });
	const b = await E.buildEpub(E.split('제1화\n나', { mode: 'auto' }).chapters, { ...opts, title: '하나' });
	const z = await E.bundle([{ title: '하나', data: a }, { title: '하나', data: b }]);
	const es = listEntries(z);
	assert.deepEqual(es.map((e) => [e.name, e.method]), [['하나.epub', 0], ['하나 (2).epub', 0]]);
	// 안의 epub 이 그대로 다시 열린다
	const inner = await readEntry(z, es[1]);
	assert.deepEqual(inner, b);
	assert.match(await readText(inner, listEntries(inner).find((e) => e.name === 'OEBPS/text/c0001.xhtml')), /<p>나<\/p>/);
});
