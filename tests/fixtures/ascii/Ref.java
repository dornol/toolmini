import java.nio.file.*;
import java.util.*;
import javax.tools.*;

// cases.json 의 Java 유니코드 이스케이프 출력을 Java 문자열 리터럴로 컴파일해 본다: 컴파일되는지, 되면 같은 글자인지 (UTF-16 단위 16진수)
// java Ref.java <그 출력이 한 줄에 하나인 파일>
public class Ref {
	public static void main(String[] a) throws Exception {
		List<String> lines = Files.readAllLines(Path.of(a[0]));
		JavaCompiler jc = ToolProvider.getSystemJavaCompiler();
		Path dir = Files.createTempDirectory("ref");
		StringBuilder out = new StringBuilder("[\n");
		for (int i = 0; i < lines.size(); i++) {
			String cls = "C" + i;
			Path src = dir.resolve(cls + ".java");
			Files.writeString(src, "public class " + cls + " { public static String S = \"" + lines.get(i) + "\"; }\n");
			int rc = jc.run(null, null, new java.io.ByteArrayOutputStream(), "-d", dir.toString(), src.toString());
			String v;
			if (rc != 0) v = "{\"error\": \"compile\"}";
			else {
				try (var cl = new java.net.URLClassLoader(new java.net.URL[] { dir.toUri().toURL() })) {
					String s = (String) cl.loadClass(cls).getField("S").get(null);
					StringBuilder h = new StringBuilder();
					for (char ch : s.toCharArray()) h.append(h.length() > 0 ? " " : "").append(String.format("%04x", (int) ch));
					v = "\"" + h + "\"";
				}
			}
			out.append(i > 0 ? ",\n" : "").append(" ").append(v);
		}
		System.out.print(out.append("\n]\n"));
	}
}
