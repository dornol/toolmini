// maven-artifact 로: 정렬(ComparableVersion), getCanonical, 범위(VersionRange.createFromVersionSpec)마다 맞는 버전·가장 높은 것
// 입력: versions.txt, ranges.txt (한 줄에 하나). 출력: JSON
import java.nio.file.*;
import java.util.*;
import org.apache.maven.artifact.versioning.*;

public class Ref {
  static String q(String s) { return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""; }
  public static void main(String[] a) throws Exception {
    List<String> versions = Files.readAllLines(Paths.get(a[0]));
    List<String> ranges = Files.readAllLines(Paths.get(a[1]));
    List<String> sorted = new ArrayList<>(versions);
    sorted.sort((x, y) -> new ComparableVersion(x).compareTo(new ComparableVersion(y)));
    StringBuilder sb = new StringBuilder("{\n \"sorted\": [");
    for (int i = 0; i < sorted.size(); i++) sb.append(i > 0 ? ", " : "").append(q(sorted.get(i)));
    sb.append("],\n \"canonical\": {");
    for (int i = 0; i < versions.size(); i++) sb.append(i > 0 ? ", " : "").append(q(versions.get(i))).append(": ").append(q(new ComparableVersion(versions.get(i)).getCanonical()));
    sb.append("},\n \"ranges\": [");
    for (int i = 0; i < ranges.size(); i++) {
      String r = ranges.get(i);
      sb.append(i > 0 ? ",\n  " : "\n  ").append("{\"range\": ").append(q(r));
      try {
        VersionRange vr = VersionRange.createFromVersionSpec(r);
        List<String> m = new ArrayList<>();
        for (String v : sorted) if (vr.getRecommendedVersion() != null || vr.containsVersion(new DefaultArtifactVersion(v))) m.add(v);
        sb.append(", \"matched\": [");
        for (int j = 0; j < m.size(); j++) sb.append(j > 0 ? ", " : "").append(q(m.get(j)));
        sb.append("], \"best\": ").append(m.isEmpty() ? "null" : q(m.get(m.size() - 1)));
        sb.append(", \"recommended\": ").append(vr.getRecommendedVersion() == null ? "null" : q(vr.getRecommendedVersion().toString()));
      } catch (InvalidVersionSpecificationException e) {
        sb.append(", \"error\": true, \"message\": ").append(q(e.getMessage()));
      }
      sb.append("}");
    }
    sb.append("\n ]\n}");
    System.out.println(sb);
  }
}
