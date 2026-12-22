// cases.json 에서 뽑은 Java 리터럴 목록(java-in.txt: 한 줄에 하나, 따옴표 포함)을 소스로 만들어 컴파일하고,
// 각 문자열의 UTF-16 코드 단위와 Pattern.quote 없이 우리 정규식 이스케이프가 원문과만 맞는지 → stdout(JSON)
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;
import javax.tools.*;

public class Ref {
  public static void main(String[] a) throws Exception {
    List<String> lits = Files.readAllLines(Path.of(a[0]));
    List<String> regs = Files.readAllLines(Path.of(a[1]));
    List<String> plain = Files.readAllLines(Path.of(a[2]));
    StringBuilder src = new StringBuilder("public class Lits { public static final String[] V = {\n");
    for (String l : lits) src.append(l).append(",\n");
    src.append("}; }\n");
    Path dir = Files.createTempDirectory("lits");
    Files.writeString(dir.resolve("Lits.java"), src.toString());
    JavaCompiler jc = ToolProvider.getSystemJavaCompiler();
    if (jc.run(null, null, null, "-encoding", "UTF-8", "-d", dir.toString(), dir.resolve("Lits.java").toString()) != 0) throw new RuntimeException("compile failed");
    var cl = new java.net.URLClassLoader(new java.net.URL[] { dir.toUri().toURL() });
    String[] v = (String[]) cl.loadClass("Lits").getField("V").get(null);
    StringBuilder out = new StringBuilder("{\"literals\": [");
    for (int i = 0; i < v.length; i++) out.append(i > 0 ? "," : "").append("\"").append(u16(v[i])).append("\"");
    out.append("], \"regex\": [");
    for (int i = 0; i < regs.size(); i++) {
      String s = unhex(plain.get(i));
      String re = unhex(regs.get(i));
      boolean ok;
      try { ok = Pattern.compile(re).matcher(s).matches() && !Pattern.compile(re).matcher(s + "x").matches(); } catch (Exception e) { ok = false; }
      out.append(i > 0 ? "," : "").append(ok);
    }
    System.out.println(out.append("]}"));
  }
  static String u16(String s) {
    StringBuilder b = new StringBuilder();
    for (int i = 0; i < s.length(); i++) b.append(i > 0 ? " " : "").append(String.format("%04x", (int) s.charAt(i)));
    return b.toString();
  }
  static String unhex(String h) {
    StringBuilder b = new StringBuilder();
    if (!h.isEmpty()) for (String x : h.split(" ")) b.append((char) Integer.parseInt(x, 16));
    return b.toString();
  }
}
