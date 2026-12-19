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
	assert.deepEqual(p('Pattern.compile("\\\\d+\\\\.\\\\d+")'), { pattern: '\\d+\\.\\d+', flags: 'g', from: 'java' });
	assert.deepEqual(p('private static final Pattern P = Pattern.compile("say \\"hi\\"", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);'), { pattern: 'say "hi"', flags: 'gis', from: 'java' });
});

it('Python raw string 과 re 플래그', () => {
	assert.deepEqual(p('re.compile(r"(\\w+)@example\\.com", re.I | re.M)'), { pattern: '(\\w+)@example\\.com', flags: 'gim', from: 'python' });
	assert.deepEqual(p("re.sub(r'\\s+', ' ', text, flags=re.S)"), { pattern: '\\s+', flags: 'gs', from: 'python' });
	assert.equal(p('re.compile("\\\\d+")'), undefined); // raw 가 아니면 escape 규칙이 달라 읽지 않음
});
