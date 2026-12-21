import { it } from 'vitest';
// regexlit.ts 를 실제 Java 21 컴파일러·Python 3.13 과 맞춘다 (tests/fixtures/regexlit, make.sh·Docker 시험 regexlit 이 만듦):
// Pattern.compile 줄을 컴파일해 나온 패턴·플래그, re 호출에서 Python 이 실제로 flags 로 받는 인자와 견줘,
// 우리가 JS(v 플래그)로 옮긴 패턴이 시험 문자열 60여 개에서 Java·Python 엔진과 같은 자리를 찾는지 본다. JS 리터럴은 Node 가 직접 평가
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRegexLiteral as p } from '../../src/lib/regexlit.ts';
import { JAVA, PYTHON, JS, PROBES } from '../fixtures/regexlit/gen.mjs';

const FX = new URL('../fixtures/regexlit/', import.meta.url);
const RJ = JSON.parse(fs.readFileSync(new URL('ref-java.json', FX), 'utf8'));
const RP = JSON.parse(fs.readFileSync(new URL('ref-python.json', FX), 'utf8'));

// 우리가 옮긴 JS 정규식(v 플래그)이 시험 문자열마다 찾은 자리 (UTF-16)
const spans = (r) => PROBES.map((s) => [...s.matchAll(new RegExp(r.pattern, r.flags.includes('g') ? r.flags : r.flags + 'g'))].map((m) => [m.index, m.index + m[0].length]));
// 일부러 남긴 차이: 알려 주는 것(note)과, U+0085(NEL)·빈 매치 뒤 서로게이트 반쪽처럼 실제로 거의 안 만나는 것
const KNOWN_JAVA = {
	'Pattern p = Pattern.compile("(a)|\\\\1");': /아직 잡히지 않았으면/,
	'Pattern p = Pattern.compile("é+", Pattern.CASE_INSENSITIVE);': /UNICODE_CASE 가 없으면 ASCII 만/,
	'Pattern p = Pattern.compile("^\\\\w+$", Pattern.MULTILINE);': null, // Java 는 U+0085 도 줄 끝
	'Pattern p = Pattern.compile(".+");': null, // Java 의 . 은 U+0085 를 뺌
	'Pattern p = Pattern.compile("a|");': null // Java 는 빈 매치 뒤 한 UTF-16 칸씩 (😀 가운데서도 매치)
};

it('Java 21: 모든 줄에서 JS 로 옮긴 패턴이 Java 와 같은 자리를 찾는다 (\\p{…}·POSIX 이름·\\A \\z \\Z·$·\\s·\\h·\\R·교집합·합집합·\\G·8진·\\x{…}, 문자열 escape·COMMENTS)', () => {
	assert.equal(RJ.length, JAVA.length);
	const bad = [];
	for (const r of RJ) {
		assert.ok(!r.error, r.line);
		const o = p(r.line);
		const same = JSON.stringify(spans(o)) === JSON.stringify(r.finds);
		if (r.line in KNOWN_JAVA) {
			assert.equal(same, false, `차이가 사라짐: ${r.line}`);
			if (KNOWN_JAVA[r.line]) assert.match((o.notes ?? []).join(' '), KNOWN_JAVA[r.line], r.line);
		} else if (!same) bad.push(`${r.line} → /${o.pattern}/${o.flags}`);
	}
	assert.deepEqual(bad, []);
});

it('Python 3.13: 모든 줄에서 JS 로 옮긴 패턴이 Python 과 같은 자리를 찾는다 (유니코드 \\w \\d \\s \\b, ^·$·., \\Z, {,n}, (?P…), re.A, VERBOSE)', () => {
	assert.equal(RP.length, PYTHON.length);
	const bad = [];
	for (const r of RP) {
		assert.ok(!r.error, r.line);
		const o = p(r.line);
		if (JSON.stringify(spans(o)) !== JSON.stringify(r.finds)) bad.push(`${r.line} → /${o.pattern}/${o.flags}`);
	}
	assert.deepEqual(bad, []);
});

it('예전에는 말없이 다르게 찾던 것들 (그대로 JS 에 넣으면)', () => {
	// 옮기지 않고 패턴 글을 그대로 쓰면 Java·Python 과 다른 자리를 찾던 줄 수 (v 플래그 없이는 \p{L} 이 글자 p{L})
	const raw = (r, pattern) => PROBES.map((s) => { try { return [...s.matchAll(new RegExp(pattern, 'g'))].map((m) => [m.index, m.index + m[0].length]); } catch { return 'error'; } });
	const silent = [...RJ, ...RP].filter((r) => { const x = raw(r, r.pattern); return x.every((v) => v !== 'error') && JSON.stringify(x) !== JSON.stringify(r.finds); }).length;
	assert.ok(silent >= 40, String(silent));
});

it('re.sub·split 의 플래그 자리가 아닌 re.I 는 Python 처럼 플래그로 쓰지 않고 알려 준다', () => {
	const misplaced = RP.filter((r) => r.misplaced.length).map((r) => r.line);
	assert.deepEqual(misplaced, ['out = re.sub(r"x", "y", text, re.I)', 'parts = re.split(r"x", text, re.I)']);
	for (const line of misplaced) {
		const r = p(line);
		assert.equal(r.flags, 'gv', line);
		assert.match(r.notes[0], /flags=re\.I/);
	}
	assert.equal(p('out = re.subn(r"x", "y", text, 0, re.I)').flags, 'giv');
	assert.equal(p('parts = re.split(r"x", text, 0, re.I | re.M)').flags, 'giv');
});

it('COMMENTS·VERBOSE 는 공백·주석을 지운 패턴으로 (Java 는 [] 안 공백도, Python 은 [] 안 공백은 그대로)', () => {
	assert.equal(p('Pattern p = Pattern.compile("[a b]+ # 공백도 무시\\n | x\\\\ y | \\\\#", Pattern.COMMENTS);').pattern, '[ab]+|x y|#');
	assert.equal(p('pat = re.compile(r"[a b]+ # 공백 \\# 은 글자", re.VERBOSE)').pattern, '[a b]+');
	// 옮긴 패턴은 모두 JS 정규식으로 컴파일된다 ((?i)·\Q…\E·(?P<n>…) 처럼 JS 에 없는 문법도 바꿔 둠)
	for (const line of [...JAVA, ...PYTHON]) new RegExp(p(line).pattern, p(line).flags);
	assert.deepEqual(p('Pattern p = Pattern.compile("(?i)abc");'), { pattern: 'abc', flags: 'giv', from: 'java' });
	assert.equal(p('Pattern p = Pattern.compile("\\\\Q.*\\\\E");').pattern, '\\.\\*');
	assert.equal(p('found = re.findall(r"(?P<k>\\w+)=(?P=k)", text)').pattern, '(?<k>[\\p{L}\\p{N}_]+)=\\k<k>');
});

it('JS 리터럴: Node 가 평가한 source·flags 와 같다', () => {
	for (const line of JS) {
		const re = new Function(`return ${line}`)();
		const r = p(line);
		assert.equal(new RegExp(r.pattern, r.flags).source, re.source, line);
		assert.equal(r.flags, re.flags.split('').sort().join('') === r.flags.split('').sort().join('') ? r.flags : re.flags, line);
	}
});
