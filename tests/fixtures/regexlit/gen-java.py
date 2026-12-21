# cases.json 의 Java 줄을 그대로 메서드 안에 넣은 Cases.java 를 /out 에 쓴다 (줄은 Pattern p 를 만든다; private static final 은 지역 변수로 바꿈)
# 실행하면 원래 패턴·플래그와 시험 문자열마다 찾은 자리(UTF-16)를 /out/ref-java.json 에 쓴다 (JS 로 옮긴 것과의 비교는 단위 시험)
import json
C = json.load(open('/w/cases.json'))
def jch(c):
    o = ord(c)
    if c == '\\': return '\\\\'
    if c == '"': return '\\"'
    if c == '\n': return '\\n'
    if c == '\r': return '\\r'
    if c == '\t': return '\\t'
    if o < 0x20 or o == 0x7f: return '\\%03o' % o  # 제어 문자는 8진 (\\u000a 는 컴파일러가 먼저 풀어 줄바꿈이 됨)
    if o < 128: return c
    if o > 0xffff: return '\\u%04x\\u%04x' % (0xd800 + ((o - 0x10000) >> 10), 0xdc00 + ((o - 0x10000) & 0x3ff))  # 서로게이트 쌍
    return '\\u%04x' % o
def jstr(s):
    return '"' + ''.join(jch(c) for c in s) + '"'
methods, calls = [], []
for i, c in enumerate(C['java']):
    line = c['line'].replace('private static final ', '')
    methods.append(f'static Pattern c{i}() {{ {line} return p; }}')
    calls.append(f'one(out, {jstr(c["line"])}, () -> c{i}());')
probes = ', '.join(jstr(p) for p in C['probes'])
src = f'''import java.util.*;
import java.util.function.*;
import java.util.regex.*;
import java.nio.file.*;
public class Cases {{
  static final String[] PROBES = {{ {probes} }};
  {chr(10).join(methods)}
  static String q(String s) {{ StringBuilder b = new StringBuilder("\\""); for (char c : s.toCharArray()) {{ if (c == '"' || c == '\\\\') b.append('\\\\').append(c); else if (c < 0x20 || c > 0x7e) b.append(String.format("\\\\u%04x", (int) c)); else b.append(c); }} return b.append('"').toString(); }}
  // 시험 문자열마다 find() 로 찾은 [시작, 끝] (UTF-16 자리)
  static String finds(Pattern p) {{ StringBuilder b = new StringBuilder("["); for (int k = 0; k < PROBES.length; k++) {{ Matcher m = p.matcher(PROBES[k]); b.append(k > 0 ? ", [" : "["); boolean first = true; while (m.find()) {{ b.append(first ? "" : ", ").append("[").append(m.start()).append(", ").append(m.end()).append("]"); first = false; }} b.append("]"); }} return b.append("]").toString(); }}
  static void one(List<String> out, String line, Supplier<Pattern> make) {{
    Pattern p;
    try {{ p = make.get(); }} catch (PatternSyntaxException e) {{ out.add("{{\\"line\\": " + q(line) + ", \\"error\\": " + q(e.getDescription()) + "}}"); return; }}
    List<String> names = new ArrayList<>();
    int f = p.flags();
    if ((f & Pattern.CASE_INSENSITIVE) != 0) names.add("CASE_INSENSITIVE");
    if ((f & Pattern.MULTILINE) != 0) names.add("MULTILINE");
    if ((f & Pattern.DOTALL) != 0) names.add("DOTALL");
    if ((f & Pattern.COMMENTS) != 0) names.add("COMMENTS");
    if ((f & Pattern.UNICODE_CASE) != 0) names.add("UNICODE_CASE");
    if ((f & Pattern.UNICODE_CHARACTER_CLASS) != 0) names.add("UNICODE_CHARACTER_CLASS");
    out.add("{{\\"line\\": " + q(line) + ", \\"pattern\\": " + q(p.pattern()) + ", \\"flags\\": " + names.stream().map(n -> "\\"" + n + "\\"").toList() + ", \\"finds\\": " + finds(p) + "}}");
  }}
  public static void main(String[] a) throws Exception {{
    List<String> out = new ArrayList<>();
    {chr(10).join(calls)}
    Files.writeString(Path.of("/out/ref-java.json"), "[\\n" + String.join(",\\n", out) + "\\n]\\n");
    System.out.println("java " + System.getProperty("java.version"));
  }}
}}
'''
open('/out/Cases.java', 'w', encoding='utf-8').write(src)
