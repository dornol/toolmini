import { it } from 'vitest';
// dummytext.ts (/fakedata 더미 글): 단위마다 정확한 개수, 같은 시드면 같은 글, 바이트(UTF-8·CP949)를 넘지 않고 딱 맞춤
import assert from 'node:assert/strict';
import { dummyText, measure, byteLength } from '../../src/lib/dummytext.ts';

const base = { lang: 'lorem', unit: 'paragraphs', count: 3, classic: true, html: false, seed: 'a' };

it('문단·문장·단어 개수와 고전 첫 문장, HTML <p>', () => {
	const p = dummyText(base);
	assert.equal(p.split('\n\n').length, 3);
	assert.ok(p.startsWith('Lorem ipsum dolor sit amet, consectetur adipiscing elit'));
	assert.equal(dummyText({ ...base, html: true }).split('\n').filter((l) => /^<p>.*<\/p>$/.test(l)).length, 3);
	const s = dummyText({ ...base, unit: 'sentences', count: 7, classic: false });
	assert.equal(s.match(/\./g).length, 7);
	assert.ok(!s.startsWith('Lorem ipsum dolor sit amet, consectetur'));
	for (const n of [1, 5, 50, 333]) assert.equal(measure(dummyText({ ...base, unit: 'words', count: n })).words, n);
	assert.equal(dummyText({ ...base, unit: 'words', count: 0 }), '');
	const ko = dummyText({ ...base, lang: 'ko', unit: 'sentences', count: 4 });
	assert.match(ko, /[가-힣]/);
	assert.equal(ko.match(/\./g).length, 4);
});

it('글자·바이트 수는 정확히 그 수 (한글이 모자라면 . 으로 채움, 끝 공백 없음)', () => {
	for (const lang of ['lorem', 'ko'])
		for (const n of [1, 2, 3, 10, 99, 255, 1000, 4000]) {
			assert.equal(measure(dummyText({ ...base, lang, unit: 'chars', count: n })).chars, n, `${lang} chars ${n}`);
			const u = dummyText({ ...base, lang, unit: 'bytes-utf8', count: n });
			assert.equal(byteLength(u, 'bytes-utf8'), n, `${lang} utf8 ${n}`);
			const e = dummyText({ ...base, lang, unit: 'bytes-euckr', count: n });
			assert.equal(byteLength(e, 'bytes-euckr'), n, `${lang} euckr ${n}`);
			assert.ok(!/ $/.test(u) && !/ $/.test(e));
		}
	// 영문은 바이트 = 글자라 딱 맞음
	assert.equal(byteLength(dummyText({ ...base, unit: 'bytes-utf8', count: 777 }), 'bytes-utf8'), 777);
	// 한글 3바이트(UTF-8)·2바이트(CP949) 세기
	assert.deepEqual(measure('가a'), { chars: 2, words: 1, utf8: 4, euckr: 3, lines: 1 });
});

it('같은 시드면 같은 글, 시드가 다르면 다른 글', () => {
	const o = { ...base, lang: 'ko', unit: 'paragraphs', count: 2 };
	assert.equal(dummyText(o), dummyText(o));
	assert.notEqual(dummyText(o), dummyText({ ...o, seed: 'b' }));
});
