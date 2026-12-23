// gen.mjs 가 만든 파일을 Java ImageIO.read 로 → ref-java.json (업로드 처리에서 흔히 쓰는 기본 API 가 무엇을 내는지)
// 사용: javac Ref.java && java Ref <gen 출력 폴더>  (JDK 8 에서도 돌게 옛 문법으로)
import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.file.*;
import java.util.stream.*;
import java.util.*;
import javax.imageio.ImageIO;

public class Ref {
  static String esc(String s) { return s == null ? "null" : "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ") + "\""; }
  public static void main(String[] a) throws Exception {
    Path files = Paths.get(a[0], "files");
    List<Path> list;
    try (Stream<Path> s = Files.list(files)) { list = s.filter(p -> !p.toString().endsWith(".rsvg.png")).sorted().collect(Collectors.toList()); }
    StringBuilder sb = new StringBuilder("{\n");
    for (int i = 0; i < list.size(); i++) {
      Path p = list.get(i);
      String r;
      try {
        BufferedImage im = ImageIO.read(p.toFile());
        r = im == null ? "{\"result\": null}" : "{\"w\": " + im.getWidth() + ", \"h\": " + im.getHeight() + ", \"type\": " + im.getType() + "}";
      } catch (Throwable t) {
        r = "{\"error\": " + esc(t.getClass().getName()) + ", \"message\": " + esc(t.getMessage()) + "}";
      }
      sb.append(" ").append(esc(p.getFileName().toString())).append(": ").append(r).append(i + 1 < list.size() ? ",\n" : "\n");
    }
    System.out.print(sb.append("}\n"));
  }
}
