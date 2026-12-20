import { it } from 'vitest';
// regexlit.ts 를 실제 Java 21 컴파일러·Python 3.13 과 맞춘다 (tests/fixtures/regexlit, make.sh·Docker 시험 regexlit 이 만듦):
// Pattern.compile 줄을 컴파일해 나온 패턴·플래그, re 호출에서 Python 이 실제로 flags 로 받는 인자와 견줘,
// 우리가 옮긴 패턴·플래그가 시험 문자열 30여 개에서 원래 것과 같은 자리를 찾는지 본다. JS 리터럴은 Node 가 직접 평가
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRegexLiteral as p } from '../../src/lib/regexlit.ts';
import { JAVA, PYTHON, JS } from '../fixtures/regexlit/gen.mjs';

const FX = new URL('../fixtures/regexlit/', import.meta.url);
const RJ = JSON.parse(fs.readFileSync(new URL('ref-java.json', FX), 'utf8'));
const RP = JSON.parse(fs.readFileSync(new URL('ref-python.json', FX), 'utf8'));

it('Java: 모든 줄을 읽고, 옮긴 패턴이 Java 와 같은 자리를 찾는다 (문자열 escape·\\uXXXX·8진·\\s, COMMENTS 모드)', () => {
	assert.equal(RJ.length, JAVA.length);
	for (const r of RJ) {
		assert.equal(r.sameMatches, true, r.line);
		// 패턴 글이 다른 것은 JS 로 옮기느라 바꾼 것뿐: COMMENTS(공백·주석 지움), 맨 앞 (?i), \Q…\E
		assert.equal(r.samePattern, !(r.flags.includes('COMMENTS') || /\(\?i\)|\\Q/.test(r.pattern)), r.line);
	}
});

it('Python: 모든 줄을 읽고, 옮긴 패턴·플래그가 Python 과 같은 자리를 찾는다 (VERBOSE 모드, 플래그 자리)', () => {
	assert.equal(RP.length, PYTHON.length);
	for (const r of RP) {
		assert.equal(r.sameMatches, true, r.line);
		assert.equal(r.samePattern, !r.flags.includes('X'), r.line);
	}
});

it('re.sub·split 의 플래그 자리가 아닌 re.I 는 Python 처럼 플래그로 쓰지 않고 알려 준다', () => {
	const misplaced = RP.filter((r) => r.misplaced.length).map((r) => r.line);
	assert.deepEqual(misplaced, ['out = re.sub(r"x", "y", text, re.I)', 'parts = re.split(r"x", text, re.I)']);
	for (const line of misplaced) {
		const r = p(line);
		assert.equal(r.flags, 'g', line);
		assert.match(r.notes[0], /flags=re\.I/);
	}
	assert.equal(p('out = re.subn(r"x", "y", text, 0, re.I)').flags, 'gi');
	assert.equal(p('parts = re.split(r"x", text, 0, re.I | re.M)').flags, 'gim');
});

it('COMMENTS·VERBOSE 는 공백·주석을 지운 패턴으로 (Java 는 [] 안 공백도, Python 은 [] 안 공백은 그대로)', () => {
	assert.equal(p('Pattern p = Pattern.compile("[a b]+ # 공백도 무시\\n | x\\\\ y | \\\\#", Pattern.COMMENTS);').pattern, '[ab]+|x y|#');
	assert.equal(p('pat = re.compile(r"[a b]+ # 공백 \\# 은 글자", re.VERBOSE)').pattern, '[a b]+');
	// 옮긴 패턴은 모두 JS 정규식으로 컴파일된다 ((?i)·\Q…\E·(?P<n>…) 처럼 JS 에 없는 문법도 바꿔 둠)
	for (const line of [...JAVA, ...PYTHON]) new RegExp(p(line).pattern, p(line).flags);
	assert.deepEqual(p('Pattern p = Pattern.compile("(?i)abc");'), { pattern: 'abc', flags: 'gi', from: 'java' });
	assert.equal(p('Pattern p = Pattern.compile("\\\\Q.*\\\\E");').pattern, '\\.\\*');
	assert.equal(p('found = re.findall(r"(?P<k>\\w+)=(?P=k)", text)').pattern, '(?<k>\\w+)=\\k<k>');
});

it('JS 리터럴: Node 가 평가한 source·flags 와 같다', () => {
	for (const line of JS) {
		const re = new Function(`return ${line}`)();
		const r = p(line);
		assert.equal(new RegExp(r.pattern, r.flags).source, re.source, line);
		assert.equal(r.flags, re.flags.split('').sort().join('') === r.flags.split('').sort().join('') ? r.flags : re.flags, line);
	}
});
