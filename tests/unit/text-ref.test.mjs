import { it } from 'vitest';
// text.ts 를 남의 구현과 맞춘다 (tests/fixtures/text, make.sh 로 다시 만듦):
// 한글 음절 11172자 분해 = Python unicodedata NFD, 자모 조합·두벌식 한영 변환·초성 = es-hangul(Toss) 2.4.0,
// 단어 나누기·대소문자 형식 = change-case 5.4.4, 글자(grapheme) 수 = Unicode GraphemeBreakTest
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../../src/lib/text.ts';

const FX = new URL('../fixtures/text/', import.meta.url);
const C = JSON.parse(fs.readFileSync(new URL('cases.json', FX), 'utf8'));
const JS = JSON.parse(fs.readFileSync(new URL('ref-js.json', FX), 'utf8'));

it('한글 음절 11172자 분해가 Python unicodedata(NFD → 호환 자모)와 같고, 다시 조합하면 제자리', () => {
	const rows = fs.readFileSync(new URL('ref-py.tsv', FX), 'utf8').trim().split('\n');
	assert.equal(rows.length, 11172);
	const diffs = [];
	for (const row of rows) {
		const [syl, jamo] = row.split('\t');
		if (T.decompose(syl) !== jamo) diffs.push(`${syl}: ${T.decompose(syl)} ≠ ${jamo}`);
		if (T.compose(jamo) !== syl) diffs.push(`compose ${jamo}: ${T.compose(jamo)} ≠ ${syl}`);
	}
	assert.deepEqual(diffs.slice(0, 20), []);
});

it('겹받침·이중 모음까지 나누기·초성이 es-hangul 과 같다 (NFD 로 들어와도)', () => {
	for (const s of C.hangul) {
		assert.equal(T.decompose(s, true), JS.disassemble[s], s);
		assert.equal(T.decompose(s.normalize('NFD'), true), JS.disassemble[s], `${s} (NFD)`);
		// es-hangul getChoseong 은 한글이 아닌 글자(Hello)를 버리지만 우리는 둔다 — 한글만인 입력에서 같고, 나머지는 우리 방식을 따로 본다
		if (!/[A-Za-z]/.test(s)) assert.equal(T.choseong(s), JS.choseong[s], s);
	}
	assert.equal(T.choseong('Hello 세계'), 'Hello ㅅㄱ');
});

it('자모 조합(받침 넘김·겹받침·이중 모음)이 es-hangul assemble 과 같다', () => {
	for (const s of C.jamo) assert.equal(T.compose(s), JS.assemble[s], s);
});

it('두벌식 한영 오타 변환이 양쪽 모두 es-hangul 과 같다', () => {
	for (const s of C.qwerty) assert.equal(T.engToKor(s), JS.qwerty[s], s);
	for (const s of C.hangul) assert.equal(T.korToEng(s), JS.toQwerty[s], s);
});

it('단어 나누기와 camel·pascal·snake·constant·kebab·train·dot 이 change-case 와 같다', () => {
	const diffs = [];
	for (const s of C.idents) {
		const r = JS.case[s];
		if (JSON.stringify(T.words(s)) !== JSON.stringify(r.words)) diffs.push(`${s} words ${JSON.stringify(T.words(s))} ≠ ${JSON.stringify(r.words)}`);
		for (const k of ['camel', 'pascal', 'snake', 'constant', 'kebab', 'train', 'dot']) {
			// change-case 는 camel·pascal 에서 숫자로 시작하는 단어 앞에 _ 를 넣는다 (iPhone_15Pro, 되돌리기용). 우리는 lodash 처럼 붙인다
			const want = k === 'camel' || k === 'pascal' ? r[k].replace(/_(?=\d)/g, '') : r[k];
			if (T.convertCase(s, k) !== want) diffs.push(`${s} ${k}: ${T.convertCase(s, k)} ≠ ${want}`);
		}
	}
	assert.deepEqual(diffs, []);
	assert.equal(T.convertCase('iPhone 15 Pro', 'camel'), 'iPhone15Pro');
});

// GraphemeBreakTest 는 이 Node 의 ICU 와 같은 유니코드 판일 때만 맞춰 본다
const GBT = fs.readFileSync(new URL('GraphemeBreakTest.txt', FX), 'utf8');
const gbtVersion = /GraphemeBreakTest-(\d+\.\d+)/.exec(GBT)[1];
it.skipIf(process.versions.unicode !== gbtVersion)(`글자 수가 Unicode ${gbtVersion} GraphemeBreakTest 전부와 같다`, () => {
	let n = 0;
	const diffs = [];
	for (const line of GBT.split('\n')) {
		const body = line.split('#')[0].trim();
		if (!body) continue;
		const s = String.fromCodePoint(...body.split(/\s+/).filter((t) => /^[0-9A-F]+$/i.test(t)).map((h) => parseInt(h, 16)));
		const want = body.split(/\s+/).filter((t) => t === '÷').length - 1;
		n++;
		if (T.graphemes(s) !== want) diffs.push(`${body}: ${T.graphemes(s)} ≠ ${want}`);
	}
	assert.ok(n > 700, `${n}줄`);
	assert.deepEqual(diffs.slice(0, 10), []);
});
