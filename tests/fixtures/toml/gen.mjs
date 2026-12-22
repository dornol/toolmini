// /yaml 의 TOML: 우리가 쓴 TOML 과 읽은 값 → cases.json (make.sh 가 Python tomllib 로 같은지 본다)
// node_modules/.bin/jiti gen.mjs > cases.json
import * as T from "../../../src/lib/toml.ts";

// JSON 값 → TOML 로 쓰기 (tomllib 가 읽으면 원래 값이어야)
export const VALUES = {
  config: { title: "toolmini", owner: { name: "홍길동", dob: "1979-05-27" }, database: { enabled: true, ports: [8000, 8001, 8002], data: [["delta", "phi"], [3.14]], temp_targets: { cpu: 79.5, case: 72.0 } }, servers: { alpha: { ip: "10.0.0.1", role: "frontend" }, beta: { ip: "10.0.0.2", role: "backend" } } },
  aot: { products: [{ name: "Hammer", sku: 738594937 }, {}, { name: "Nail", sku: 284758393, color: "gray" }], fruits: [{ name: "apple", physical: { color: "red", shape: "round" }, varieties: [{ name: "red delicious" }, { name: "granny smith" }] }] },
  keys: { "a.b": 1, "key with space": "v", "": "empty", 한글: "키", 'quote"d': { "x.y": [1, { inner: true }] } },
  strings: { esc: 'tab\there "quote" back\\slash\nnewline\r\u0001\u007f', emoji: "😀", long: "x".repeat(200), empty: "" },
  numbers: { int: 9007199254740991, neg: -42, float: 1.5, exp: 1e300, small: 5e-324, zero: 0, negzero: -0, half: 0.5 },
  nested: { a: { b: { c: { d: 1 } } }, empty: {}, arr_empty: [], mixed: [1, "a", true, [2]] },
};

// 읽기: tomllib 와 같은 값 (날짜는 글자)
export const DOCS = {
  spec: `# 예시
title = "TOML Example"

[owner]
name = "Tom Preston-Werner"
dob = 1979-05-27T07:32:00-08:00

[database]
enabled = true
ports = [ 8000, 8001, 8002 ]
data = [ ["delta", "phi"], [3.14] ]
temp_targets = { cpu = 79.5, case = 72.0 }

[servers.alpha]
ip = "10.0.0.1"

[[products]]
name = "Hammer"
[[products]]
`,
  numbers: `a = 0xDEAD_BEEF\nb = 0o755\nc = 0b1101\nd = +1_000\ne = -0.0\nf = 6.626e-34\ng = 9_223_372_036_854_775_807\nh = 224_617.445_991_228\n`,
  strings: `a = """
Roses are red\\
    Violets are blue"""
b = '''
C:\\Users\\nodejs\\templates
'''
c = """""five quotes"""""
d = "It's"
e = "\\u00e9\\U0001F600"
`,
  dotted: `fruit.apple.color = "red"\nfruit.apple.taste.sweet = true\n[fruit.apple.texture]\nsmooth = true\n`,
  dates: `odt = 1979-05-27 07:32:00.999999Z\nldt = 1979-05-27T00:32:00\nld = 1979-05-27\nlt = 07:32:00.5\n`,
};

// 망가진 문서: tomllib 와 같은 줄에서 오류
export const BAD = {
  dupkey: "a = 1\nb = 2\na = 3\n",
  dupTable: "[a]\nx = 1\n[b]\n[a]\n",
  dottedRedef: "[fruit]\napple.color = 'red'\n[fruit.apple]\n",
  inlineFrozen: "a = { b = 1 }\n[a.c]\n",
  staticArray: "fruits = []\n[[fruits]]\n",
  unclosed: 'x = 1\ns = "abc\n',
  newlineInline: "a = { b = 1,\n c = 2 }\n",
  noValue: "a = \n",
  badEscape: 'a = "\\q"\n',
  bareWord: "a = hello\n",
  leadingZero: "a = 012\n",
  badDate: "a = 2026-02-30\n",
  overflow: "a = 9223372036854775808\n",
  twoOnLine: "a = 1 b = 2\n",
  trailingComma: "a = { b = 1, }\n",
  keyNoEq: "x = 1\n[t]\nkey\n",
};

export function cases() {
  const written = Object.fromEntries(Object.entries(VALUES).map(([k, v]) => [k, T.stringifyToml(v)]));
  const read = Object.fromEntries(Object.entries(DOCS).map(([k, v]) => [k, { text: v, value: T.tagged(T.parseToml(v)) }]));
  const bad = Object.fromEntries(
    Object.entries(BAD).map(([k, v]) => {
      try {
        T.parseToml(v);
        return [k, { text: v, line: null }];
      } catch (e) {
        return [k, { text: v, line: e.line, message: e.message }];
      }
    }),
  );
  return { written, read, bad };
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(cases(), null, 1) + "\n");
