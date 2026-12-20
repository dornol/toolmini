# cases.json 의 Java 줄을 그대로 메서드 안에 넣은 Cases.java 를 /out 에 쓴다 (줄은 Pattern p 를 만든다; private static final 은 지역 변수로 바꿈)
# 실행하면 원래 패턴·플래그와, 우리 해석으로 컴파일한 것이 시험 문자열에서 같게 찾는지를 /out/ref-java.json 에 쓴다
import json
C = json.load(open('/w/cases.json'))
def jstr(s):
    return '"' + ''.join('\\\\' if c == '\\' else '\\"' if c == '"' else '\\n' if c == '\n' else '\\t' if c == '\t' else c if ord(c) < 128 else '\\u%04x' % ord(c) for c in s) + '"'
methods, calls = [], []
for i, c in enumerate(C['java']):
    line = c['line'].replace('private static final ', '')
    methods.append(f'static Pattern c{i}() {{ {line} return p; }}')
    o = c['ours']
    ours = f'new String[] {{ {jstr(o["pattern"])}, {jstr(o["flags"])} }}' if o else 'null'
    calls.append(f'one(out, {jstr(c["line"])}, c{i}(), {ours});')
probes = ', '.join(jstr(p) for p in C['probes'])
src = f'''import java.util.*;
import java.util.regex.*;
import java.nio.file.*;
public class Cases {{
  static final String[] PROBES = {{ {probes} }};
  {chr(10).join(methods)}
  static String q(String s) {{ StringBuilder b = new StringBuilder("\\""); for (char c : s.toCharArray()) {{ if (c == '"' || c == '\\\\') b.append('\\\\').append(c); else if (c < 0x20 || c > 0x7e) b.append(String.format("\\\\u%04x", (int) c)); else b.append(c); }} return b.append('"').toString(); }}
  static String finds(Pattern p) {{ StringBuilder b = new StringBuilder(); for (String s : PROBES) {{ Matcher m = p.matcher(s); b.append('['); while (m.find()) b.append(m.start()).append('-').append(m.end()).append(' '); b.append(']'); }} return b.toString(); }}
  static void one(List<String> out, String line, Pattern p, String[] ours) {{
    List<String> names = new ArrayList<>();
    int f = p.flags();
    if ((f & Pattern.CASE_INSENSITIVE) != 0) names.add("CASE_INSENSITIVE");
    if ((f & Pattern.MULTILINE) != 0) names.add("MULTILINE");
    if ((f & Pattern.DOTALL) != 0) names.add("DOTALL");
    if ((f & Pattern.COMMENTS) != 0) names.add("COMMENTS");
    if ((f & Pattern.UNICODE_CASE) != 0) names.add("UNICODE_CASE");
    String r = "{{\\"line\\": " + q(line) + ", \\"pattern\\": " + q(p.pattern()) + ", \\"flags\\": " + names.stream().map(n -> "\\"" + n + "\\"").toList();
    if (ours != null) {{
      int of = 0;
      if (ours[1].contains("i")) of |= Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE; // JS 의 i 는 늘 유니코드
      if (ours[1].contains("m")) of |= Pattern.MULTILINE;
      if (ours[1].contains("s")) of |= Pattern.DOTALL;
      r += ", \\"samePattern\\": " + ours[0].equals(p.pattern()) + ", \\"sameMatches\\": " + finds(Pattern.compile(ours[0], of)).equals(finds(p));
    }}
    out.add(r + "}}");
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
