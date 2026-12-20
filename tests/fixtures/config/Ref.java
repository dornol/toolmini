import java.lang.reflect.*;
import java.nio.file.*;
import java.util.*;
import org.springframework.boot.env.*;
import org.springframework.boot.context.properties.source.ConfigurationPropertyName;
import org.springframework.boot.origin.OriginTrackedValue;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.FileSystemResource;

/** Spring Boot 가 읽은 결과: 문서마다 키=값(자바 타입). 환경변수 이름 대응도 낸다. 인자: 폴더 */
public class Ref {
  static String q(Object v) {
    String s = String.valueOf(v);
    StringBuilder b = new StringBuilder();
    for (char c : s.toCharArray()) {
      if (c == '\n') b.append("\\n"); else if (c == '\t') b.append("\\t"); else if (c == '\\') b.append("\\\\"); else b.append(c);
    }
    return b.toString();
  }
  static void dump(PropertySourceLoader l, Path f) throws Exception {
    List<PropertySource<?>> docs = l.load("x", new FileSystemResource(f));
    StringBuilder out = new StringBuilder();
    for (PropertySource<?> d : docs) {
      out.append("--- doc\n");
      Map<?, ?> m = (Map<?, ?>) d.getSource();
      for (Map.Entry<?, ?> e : m.entrySet()) {
        Object v = e.getValue() instanceof OriginTrackedValue o ? o.getValue() : e.getValue();
        out.append(e.getKey()).append(" = ").append(q(v)).append("  [").append(v == null ? "null" : v.getClass().getSimpleName()).append("]\n");
      }
    }
    Files.writeString(f.resolveSibling(f.getFileName() + ".spring.txt"), out.toString());
  }
  public static void main(String[] a) throws Exception {
    Path dir = Path.of(a[0]);
    dump(new YamlPropertySourceLoader(), dir.resolve("values.yml"));
    dump(new PropertiesPropertySourceLoader(), dir.resolve("values.properties"));
    Class<?> c = Class.forName("org.springframework.boot.context.properties.source.SystemEnvironmentPropertyMapper");
    Field inst = c.getDeclaredField("INSTANCE");
    inst.setAccessible(true);
    Object mapper = inst.get(null);
    Method toEnv = c.getDeclaredMethod("map", ConfigurationPropertyName.class);
    Method fromEnv = c.getDeclaredMethod("map", String.class);
    toEnv.setAccessible(true);
    fromEnv.setAccessible(true);
    StringBuilder out = new StringBuilder();
    for (String k : Files.readAllLines(dir.resolve("env-keys.txt"))) {
      if (k.isBlank()) continue;
      Object r;
      try { r = toEnv.invoke(mapper, ConfigurationPropertyName.of(k)); } catch (InvocationTargetException e) { r = "ERR " + e.getCause().getClass().getSimpleName(); } catch (RuntimeException e) { r = "ERR " + e.getClass().getSimpleName(); }
      out.append(k).append(" -> ").append(r).append('\n');
    }
    for (String n : Files.readAllLines(dir.resolve("env-names.txt"))) {
      if (n.isBlank()) continue;
      out.append(n).append(" <- ").append(fromEnv.invoke(mapper, n)).append('\n');
    }
    Files.writeString(dir.resolve("env.spring.txt"), out.toString());
  }
}
