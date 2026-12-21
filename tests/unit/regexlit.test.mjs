import { it } from 'vitest';
// regexlit: 붙여 넣은 정규식 리터럴 → 패턴·플래그 (src/lib/regexlit.ts)
import assert from 'node:assert/strict';
import { parseRegexLiteral as p } from '../../src/lib/regexlit.ts';

it('JS /…/flags', () => {
	assert.deepEqual(p('/^\\d{3}-\\d{4}$/gi'), { pattern: '^\\d{3}-\\d{4}$', flags: 'gi', from: 'js' });
	assert.deepEqual(p('/a\\/b[/]+/'), { pattern: 'a\\/b[/]+', flags: '', from: 'js' }); // escape 한 / 와 [] 안의 / 는 본문
	assert.equal(p('/usr/local/bin/'), undefined);
	assert.equal(p('/api/'), undefined); // 정규식 글자 없음
	assert.equal(p('/a+/\n/b+/'), undefined);
});

it('Java Pattern.compile 은 문자열 escape 를 한 겹 푼다', () => {
	assert.deepEqual(p('Pattern.compile("\\\\d+\\\\.\\\\d+")'), { pattern: '\\d+\\.\\d+', flags: 'gv', from: 'java' });
	assert.deepEqual(p('private static final Pattern P = Pattern.compile("say \\"hi\\"", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);'), { pattern: 'say "hi"', flags: 'gisv', from: 'java' });
});

it('Python raw string 과 re 플래그', () => {
	// Python str 의 \w·\s 는 유니코드 (한글도 \w): JS v 플래그 집합으로. MULTILINE 의 ^·$ 는 직접 옮겨 m 은 빠진다
	assert.deepEqual(p('re.compile(r"(\\w+)@example\\.com", re.I | re.M)'), { pattern: '([\\p{L}\\p{N}_]+)@example\\.com', flags: 'giv', from: 'python' });
	assert.deepEqual(p("re.sub(r'\\s+', ' ', text, flags=re.S)"), { pattern: '[\\t-\\r\\x1c- \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]+', flags: 'gsv', from: 'python' });
	assert.deepEqual(p('re.compile(r"\\w+", re.A)'), { pattern: '\\w+', flags: 'gv', from: 'python' });
	assert.equal(p('re.compile("\\\\d+")'), undefined); // raw 가 아니면 escape 규칙이 달라 읽지 않음
});
