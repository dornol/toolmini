// regexlit.ts 시험 사례(Java·Python 줄과 시험 문자열)를 <파일>(cases.json)로 쓴다. make.sh 가 Java·Python 엔진이 찾은 자리를 저장하고,
// 단위 시험 regexlit-ref 가 우리가 옮긴 JS 정규식이 같은 자리를 찾는지 본다
import fs from 'node:fs';

// Java: 줄은 Pattern p 에 대입해야 한다 (Ref.java 가 메서드 안에 그대로 넣고 p 를 돌려줌)
export const JAVA = [
	'Pattern p = Pattern.compile("\\\\d+\\\\.\\\\d+");',
	'Pattern p = Pattern.compile("^\\\\s*(\\\\w+)\\\\s*=\\\\s*\\"([^\\"]*)\\"$", Pattern.MULTILINE);',
	'Pattern p = Pattern.compile("[a-z]+", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);',
	'Pattern p = Pattern.compile("a.b", Pattern.DOTALL);',
	'Pattern p = Pattern.compile("C:\\\\\\\\Users\\\\\\\\(\\\\w+)");',
	'Pattern p = Pattern.compile("\\t|\\n");',
	'Pattern p = Pattern.compile("\\u0041+");',
	'Pattern p = Pattern.compile("caf\\u00e9");',
	'Pattern p = Pattern.compile("a b # 주석", Pattern.COMMENTS);',
	'Pattern p = Pattern.compile("é", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);',
	'Pattern p = Pattern.compile("(?i)abc");',
	'Pattern p = Pattern.compile("\\\\p{L}+");',
	'Pattern p = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}" , Pattern.CASE_INSENSITIVE);',
	'private static final Pattern p = Pattern.compile("^[\\\\w.+-]+@[\\\\w-]+\\\\.[\\\\w.]+$");',
	'Pattern p = Pattern.compile("\\\\\\\\");',
	'Pattern p = Pattern.compile("\\\\Q.*\\\\E");',
	'Pattern p = Pattern.compile("a\\sb");',
	'Pattern p = Pattern.compile("[a b]+ # 공백도 무시\\n | x\\\\ y | \\\\#", Pattern.COMMENTS);',
	'Pattern p = Pattern.compile("\\101\\0");'
];
export const PYTHON = [
	'pat = re.compile(r"\\d+\\.\\d+")',
	"pat = re.compile(r'^\\s*(\\w+)\\s*=\\s*\"([^\"]*)\"$', re.MULTILINE)",
	'pat = re.compile(r"[a-z]+", re.I | re.S)',
	'm = re.search(r"a.b", text, flags=re.DOTALL)',
	'out = re.sub(r"\\s+", " ", text, flags=re.IGNORECASE)',
	'out = re.sub(r"x", "y", text, re.I)',
	'parts = re.split(r",\\s*", text)',
	'ok = re.fullmatch(r"[A-Z]{3}", text, re.I)',
	'found = re.findall(r"(?P<k>\\w+)=(?P<v>\\w+)", text)',
	"pat = re.compile(r'C:\\\\Users\\\\(\\w+)')",
	'pat = re.compile(r"a b # 주석", re.X)',
	'pat = re.compile(R"\\bword\\b", re.M)',
	"pat = re.compile(r'it\\'s')",
	'out = re.subn(r"x", "y", text, 0, re.I)',
	'parts = re.split(r"x", text, re.I)',
	'parts = re.split(r"x", text, 0, re.I | re.M)',
	'pat = re.compile(r"[a b]+ # 공백 \\# 은 글자", re.VERBOSE)'
];
// Java·Python 에서 문법은 같아 보여도 JS 에서 뜻이 다른 것들 (regexjs.ts 가 옮김): 엔진이 찾은 자리를 JS 로 옮긴 것과 견준다
const jl = (re, flags) => `Pattern p = Pattern.compile("${re.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"${flags ? ', ' + flags : ''});`;
const pl = (re, flags) => `pat = re.compile(r"${re}"${flags ? ', ' + flags : ''})`;
JAVA.push(
	...[
		['\\p{L}+'], ['\\p{Lu}\\p{Ll}+'], ['\\p{IsHangul}+'], ['\\p{Alpha}+'], ['\\p{Punct}+'], ['\\p{IsAlphabetic}+'], ['\\pL+'], ['\\P{L}+'], ['[\\p{L}&&[^\\p{IsLatin}]]+'],
		['\\Aab'], ['ab\\z'], ['ab\\Z'], ['x$'], ['^\\w+$', 'Pattern.MULTILINE'], ['\\s+'], ['[\\s,]+'], ['\\S+'], ['\\h+'], ['\\v'], ['\\R'], ['\\bword\\b'], ['\\b\\w+\\b'], ['\\w+'], ['\\d+'],
		['[a-z&&[^aeiou]]+'], ['[a-d[m-p]]+'], ['[\\w&&[^\\d]]+'], ['\\x{1F600}'], ['\\0101'], ['\\x41+'], ['[\\x41-\\x43]+'], ['\\e|\\t'], ['[\\w-]+'], ['[-a]+'], ['[a\\]]+'], ['[.]+'], ['x\\.y'],
		['abc(?i)def'], ['(?i:ab)c'], ['a{2,}?'], ['(a)|\\1'], ['\\p{javaLowerCase}+'], ['[^\\s\\d]+'], ['\\w+', 'Pattern.UNICODE_CHARACTER_CLASS'], ['(?U)\\w+'], ['a*+b'], ['\\Gx'], ['é+', 'Pattern.CASE_INSENSITIVE'],
		['[^a]'], ['.+'], ['\\$\\d+'], ['a|'], ['(?<n>x)\\k<n>'], ['\\Q[x]\\E+']
	].map(([re, f]) => jl(re, f))
);
PYTHON.push(
	...[
		['\\w+'], ['\\W+'], ['\\d+'], ['\\s+'], ['\\S+'], ['\\bword\\b'], ['\\b\\w+\\b'], ['\\Bx'], ['^\\w+$', 're.M'], ['x$'], ['^x', 're.M'], ['a.b'], ['.+'], ['ab\\Z'], ['\\Aab'], ['a{,2}'], ['x{2}'],
		['(?P<k>\\w)=(?P=k)'], ['(?#comment)abc'], ['[\\w.-]+'], ['[^\\W\\d]+'], ['\\x41'], ['\\101'], ['\\U0001F600'], ['[a-z]+', 're.I'], ['\\w+', 're.A'], ['\\w+', 're.A | re.I'], ['café', 're.I'],
		['(?i)abc'], ['(?a)\\w+'], ['[&&]+'], ['[a-]+'], ['a{1,2}?'], ['\\$\\d+'], ['[\\s]+'], ['\\.\\*'], ['a|b'], ['\\d+$', 're.M']
	].map(([re, f]) => pl(re, f))
);

export const JS = ['/\\d+\\.\\d+/', '/^\\s*(\\w+)\\s*=\\s*"([^"]*)"$/m', '/[a-z]+/gi', '/a\\/b[/]c/s', '/(?<y>\\d{4})-(?<m>\\d{2})/gu', '/\\p{L}+/v', '/x*/dy'];

export const PROBES = ['abc', 'ABC', 'a\nb', 'a.b', 'axb', '123.45', 'v=1.2', '  key = "val"', 'key="v"\nk2 = "w"', 'foo bar  baz', 'a b', 'ab', '\t', '\n', 'AAA', 'café', 'CAFÉ', 'É', 'é', 'C:\\Users\\kim', 'x.y', '2026-12-20', 'user.name+tag@example.co.kr', '\\', '.*', 'a.*b', 'word', 'a word here', 'Word', "it's", 'k=v, x=y', 'x', 'X', ''];

PROBES.push('안녕 world', '٣٤ 12', 'x\n', 'x\r\n', 'a\rb', 'a\u0085b', 'a\u2028b', 'hello &&', 'aab', 'a \t\u00a0b', 'line1\nline2\n', '12-12', 'naïve café', 'Straße ÉCOLE école', '😀x', 'ab\n', 'ab\r\n', '\u0001A', 'word\u00a0word', '_a1 B2', 'mdp moo', 'Ab-cd', 'x,y\tz', '$12 $3', 'xx', 'a]b', '1\n22\n', 'x=x y=z', '\u001bE', 'ABC😀', 'xabcDEF', '한국어 Korea');

export function writeCases(file) {
	const out = { probes: PROBES, java: JAVA.map((line) => ({ line })), python: PYTHON.map((line) => ({ line })) };
	fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
}
