// regexlit.ts 시험 사례와 우리 해석 결과를<파일>(cases.json)로 쓴다. make.sh 가 Java·Python 에서 실제로 돌려 비교한다
import fs from 'node:fs';
import { parseRegexLiteral } from '../../../src/lib/regexlit.ts';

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
export const JS = ['/\\d+\\.\\d+/', '/^\\s*(\\w+)\\s*=\\s*"([^"]*)"$/m', '/[a-z]+/gi', '/a\\/b[/]c/s', '/(?<y>\\d{4})-(?<m>\\d{2})/gu', '/\\p{L}+/v', '/x*/dy'];

export const PROBES = ['abc', 'ABC', 'a\nb', 'a.b', 'axb', '123.45', 'v=1.2', '  key = "val"', 'key="v"\nk2 = "w"', 'foo bar  baz', 'a b', 'ab', '\t', '\n', 'AAA', 'café', 'CAFÉ', 'É', 'é', 'C:\\Users\\kim', 'x.y', '2026-12-20', 'user.name+tag@example.co.kr', '\\', '.*', 'a.*b', 'word', 'a word here', 'Word', "it's", 'k=v, x=y', 'x', 'X', ''];

export function writeCases(file) {
	const out = { probes: PROBES, java: JAVA.map((line) => ({ line, ours: parseRegexLiteral(line) ?? null })), python: PYTHON.map((line) => ({ line, ours: parseRegexLiteral(line) ?? null })) };
	fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
}
