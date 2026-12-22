// /text 의 이스케이프 탭을 각 언어가 실제로 읽는지 확인할 자료 → cases.json
// node_modules/.bin/jiti gen.mjs > cases.json
import * as E from "../../../src/lib/escape.ts";

export const STRINGS = [
  "plain",
  "it's",
  'say "hi"',
  "back\\slash \\n literal",
  "tab\tnew\nline\rcr",
  "\0nul\x01\x1f\x7f\x80\x9f",
  "한글 문자열",
  "😀 이모지 \u{10FFFF}",
  "$HOME `cmd` !bang",
  "a.b*c+?(d)[e]{f}|^$/-<>=!",
  "é   ",
  ",comma,",
  " lead and trail ",
  "\x1a ctrl-z %_",
  "\b\f\v",
  "0123",
  "",
  "'''",
  "\\'\\\"",
  "\0" + "1",
];
export const KEYS = ["json", "java", "js", "python", "html", "xml", "sql", "mysql", "shell", "regex-js", "regex-java", "csv"];

// 언어별로 손으로 쓴 리터럴(따옴표 안): 그 언어가 읽은 결과와 우리 "풀기" 결과를 맞춘다
export const LITERALS = {
  java: ["\\uuuu0041\\101\\7\\s\\0", "\\t\\b\\n\\r\\f\\'\\\"\\\\", "\\377\\400\\1234", "\\uD83D\\uDE00 \\uAC00"],
  python: ["\\x41\\u00e9\\U0001F600", "\\101\\7\\0\\a\\v", "\\q \\d stays", "\\'\\\"\\\\\\n"],
  js: ["\\x41\\u00e9\\u{1F600}", "\\0\\v\\q\\'", "\\uD83D\\uDE00", "a\\\nb"],
  json: ["\\u00e9\\/\\b\\f", "\\uD83D\\uDE00\\\\\\\""],
  html: ["&lt;b&gt; &amp;amp; &nbsp;x&copy;&#169;&#xA9;&#X41;", "&#128;&#150;&#0;&#xD800;&#1114112;", "&unknownent; &hellip;&mdash;&rarr;"],
  shell: ["'it'\\''s'", "\"a \\$b \\\\ \\\"c\\\" 'd'\"", "plain\\ word", "'a'\"b\"c"],
};

export function cases() {
  return {
    strings: STRINGS,
    escaped: STRINGS.map((s) =>
      Object.fromEntries(
        KEYS.map((k) => [k, E.escape(s, k, { quote: true })]).concat(
          ["json", "java", "js", "python"].map((k) => [k + "-ascii", E.escape(s, k, { quote: true, ascii: true })]),
        ),
      ),
    ),
    literals: Object.fromEntries(
      Object.entries(LITERALS).map(([k, xs]) => [
        k,
        xs.map((x) => {
          try {
            return { src: x, ours: E.unescape(x, k).text };
          } catch (e) {
            return { src: x, error: e.message };
          }
        }),
      ]),
    ),
  };
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(cases(), null, 1) + "\n");
