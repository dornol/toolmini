import { it } from 'vitest';
// homoglyph.ts 의 대응표를 Unicode TR39 confusables.txt 17.0 과 맞춘다 (tests/fixtures/homoglyph/ref-confusables.json, make.sh 로 다시 만듦):
// 우리 표의 글자는 모두 confusables 의 skeleton 이 같은 라틴 글자이고, 키릴·그리스·아르메니아 글자 가운데 라틴 한 글자로 가는 것은 표에 있거나 아래에 까닭을 적어 뺐다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CONFUSABLE, analyze } from '../../src/lib/homoglyph.ts';

const REF = JSON.parse(fs.readFileSync(new URL('../fixtures/homoglyph/ref-confusables.json', import.meta.url), 'utf8'));
const byCh = Object.fromEntries(Object.values(REF.map).map((r) => [r.ch, r]));

// confusables 에 없거나 다른 데로 가지만 넣은 것
const EXTRA = { Ԛ: 'confusables 에 없음 (모양은 Q 와 같음)', κ: 'confusables 는 ĸ(kra) 로 보냄' };
// confusables 에 있지만 뺀 것: 모양이 꽤 달라 러시아어·그리스어 단어 전체를 잘못 짚게 됨
const EXCLUDED = {
	γ: '감마는 아래가 고리', σ: '시그마는 꼬리가 있음', ϱ: '수학 기호', ϸ: '고대 글자', ͺ: '아래 붙는 부호', '\u1fbe': '아래 붙는 부호(PROSGEGRAMMENI)',
	г: '러시아어에서 흔하고 r 과 모양이 다름', ш: 'w 와 모양이 다름', Ь: 'b 와 모양이 다름', ᴦ: '작은 대문자 감마', ւ: 'i 와 모양이 다름'
};

it(`우리 표의 글자는 confusables ${REF.version} 에서 같은 라틴 글자로 간다`, () => {
	const diffs = [];
	for (const [c, l] of Object.entries(CONFUSABLE)) {
		if (EXTRA[c]) continue;
		const r = byCh[c];
		if (!r) diffs.push(`${c} U+${c.codePointAt(0).toString(16)} 없음`);
		else if (r.skeleton !== REF.latin[l]) diffs.push(`${c} → 우리 ${l}, confusables ${r.skeleton}`);
	}
	assert.deepEqual(diffs, []);
});

it('키릴·그리스·아르메니아에서 라틴 한 글자로 가는 것은 모두 표에 있거나 까닭을 적어 뺐다', () => {
	const missing = Object.values(REF.map)
		.filter((r) => ['Cyrillic', 'Greek', 'Armenian'].includes(r.script) && !CONFUSABLE[r.ch] && !EXCLUDED[r.ch])
		.map((r) => `${r.ch} ${r.name} → ${r.skeleton}`);
	assert.deepEqual(missing, []);
	for (const c of Object.keys(EXCLUDED)) assert.ok(byCh[c] && !CONFUSABLE[c], c);
});

it('새로 넣은 글자로 만든 가짜 단어를 짚는다 (ϲ·ϳ·Տ·ѵ)', () => {
	for (const [fake, real] of [['ϲlient', 'client'], ['proϳect', 'project'], ['Տecure', 'Secure'], ['serѵer', 'server'], ['ԌitHub', 'GitHub']]) {
		const h = analyze(`login to ${fake} now`).hits;
		assert.equal(h.length, 1, fake);
		assert.equal(h[0].skeleton, real);
		assert.equal(h[0].level, 'danger');
	}
	// 정상 러시아어 문장은 그대로 (г·ш 를 넣지 않은 까닭)
	assert.deepEqual(analyze('Привет, как дела? Хорошо.').hits, []);
});
