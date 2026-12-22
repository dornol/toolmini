import { it } from 'vitest';
// escape.ts 단위 테스트. 실제 언어와 맞춘 것은 escape-ref.test.mjs
import assert from 'node:assert/strict';
import * as E from '../../src/lib/escape.ts';
import { STRINGS } from '../fixtures/escape/gen.mjs';

it('이스케이프한 것을 풀면 원문 (모든 형식, 따옴표 있고 없고, ASCII 만으로)', () => {
	for (const { key } of E.ESC_LIST)
		for (const s of STRINGS) {
			if (key.startsWith('regex') || key === 'html') continue;
			for (const o of [{}, { quote: true }, { ascii: true, quote: true }]) {
				const esc = E.escape(s, key, o);
				if (key === 'shell' && s.includes('\0')) continue;
				// 따옴표 없이 이스케이프한 결과가 우연히 따옴표로 시작·끝나면 풀 때 감싼 따옴표로 읽는다 (예: SQL 의 ''') — 붙여 넣은 글을 짐작하는 규칙
				if (!o.quote && esc.length >= 2 && esc[0] === esc.at(-1) && `'"\``.includes(esc[0])) continue;
				assert.equal(E.unescape(esc, key).text, s, `${key} ${JSON.stringify(o)} ${JSON.stringify(s)} → ${esc}`);
			}
		}
	for (const s of STRINGS) assert.equal(E.unescape(E.escape(s, 'html'), 'html').text, s.replace(/[\x80-\x9f]/g, (c) => c));
});

it('정규식 이스케이프 풀기는 역슬래시만 떼고, 정규식 기호가 있으면 알린다', () => {
	assert.equal(E.unescape('a\\.b\\*', 'regex-js').text, 'a.b*');
	assert.deepEqual(E.unescape('a\\.b', 'regex-java').notes, []);
	assert.match(E.unescape('\\d+\\.\\w', 'regex-js').notes[0], /정규식 기호/);
});

it('대표 결과', () => {
	assert.equal(E.escape('it\'s "x"\n', 'java', { quote: true }), '"it\'s \\"x\\"\\n"');
	assert.equal(E.escape('한😀', 'json', { ascii: true }), '\\uD55C\\uD83D\\uDE00');
	assert.equal(E.escape('é😀', 'python', { ascii: true }), '\\xe9\\U0001f600');
	assert.equal(E.escape('é\0', 'js', { ascii: true }), '\\xE9\\x00');
	assert.equal(E.escape("it's", 'shell'), "'it'\\''s'");
	assert.equal(E.escape('safe-path/a.txt', 'shell'), 'safe-path/a.txt');
	assert.equal(E.escape('', 'shell'), "''");
	assert.equal(E.escape("O'Brien", 'sql', { quote: true }), "'O''Brien'");
	assert.equal(E.escape("a\\b'", 'mysql'), "a\\\\b\\'");
	assert.equal(E.escape('<a href="x">', 'html'), '&lt;a href=&quot;x&quot;&gt;');
	assert.equal(E.escape('a,b', 'csv'), '"a,b"');
	assert.equal(E.escape('plain', 'csv'), 'plain');
	assert.equal(E.escape('1.5*(2+3)', 'regex-java'), '1\\.5\\*\\(2\\+3\\)');
	assert.equal(E.escape('a-b', 'regex-js'), 'a-b');
});

it('풀기 오류는 위치와 함께', () => {
	assert.throws(() => E.unescape('a\\x', 'json'), /2번째 글자: JSON 에는 \\x 이 없습니다/);
	assert.throws(() => E.unescape('\\u12', 'java'), /\\u 뒤에 16진수 4자리/);
	assert.throws(() => E.unescape('ab\\', 'js'), /끝에 역슬래시/);
	assert.throws(() => E.unescape('\\u{110000}', 'js'), /10FFFF 이하/);
	assert.throws(() => E.unescape('tab\there', 'json'), /제어 문자 U\+0009/);
	assert.throws(() => E.unescape("'abc", 'shell'), /작은따옴표가 닫히지/);
	assert.throws(() => E.unescape('a b', 'shell'), /낱말이 여럿/);
	assert.throws(() => E.unescape('"$HOME"', 'shell'), /\$·`/);
	assert.throws(() => E.unescape('"a"b"', 'csv'), /"" 로 두 번/);
	assert.throws(() => E.unescape('\\q', 'java'), /Java 에는 \\q/);
});

it('알림: 모르는 HTML 엔티티, 짝 없는 SQL 따옴표, Python 의 모르는 이스케이프', () => {
	assert.match(E.unescape('&foo; &amp;', 'html').notes[0], /&foo;/);
	assert.equal(E.unescape('&foo; &amp;', 'html').text, '&foo; &');
	assert.match(E.unescape("it's", 'sql').notes[0], /짝이 없는/);
	assert.match(E.unescape('\\d', 'python').notes[0], /SyntaxWarning/);
	assert.match(E.escapeNotes('a\\b', 'sql')[0], /MySQL/);
	assert.match(E.escapeNotes('a\nb', 'shell')[0], /줄바꿈/);
});

it('붙여 넣은 글의 이스케이프 짐작', () => {
	assert.equal(E.guessEscaped('{\\"a\\":\\"b\\"}'), 'json');
	assert.equal(E.guessEscaped('"line\\nnext"'), 'json');
	assert.equal(E.guessEscaped('&lt;div&gt;'), 'html');
	assert.equal(E.guessEscaped("'it'\\''s'"), 'shell');
	assert.equal(E.guessEscaped('\\x41\\x42'), 'python');
	assert.equal(E.guessEscaped('plain text'), null);
});
