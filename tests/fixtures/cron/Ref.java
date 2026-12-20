import java.nio.file.*;
import java.time.*;
import java.util.*;

/** cases.txt 의 spring·quartz 줄마다 다음 실행 시각(UTC ISO)을 낸다: 방언|식|시간대|기준|개수|결과… */
public class Ref {
  public static void main(String[] a) throws Exception {
    for (String line : Files.readAllLines(Path.of(a[0]))) {
      if (line.isBlank() || line.startsWith("#")) continue;
      String[] p = line.split("\\|");
      if (!p[0].equals("spring") && !p[0].equals("quartz")) continue;
      ZoneId z = ZoneId.of(p[2]);
      Instant after = Instant.parse(p[3]);
      int n = Integer.parseInt(p[4]);
      List<String> out = new ArrayList<>();
      try {
        if (p[0].equals("spring")) {
          var c = org.springframework.scheduling.support.CronExpression.parse(p[1]);
          ZonedDateTime t = after.atZone(z);
          for (int i = 0; i < n && (t = c.next(t)) != null; i++) out.add(t.toInstant().toString());
        } else {
          var c = new org.quartz.CronExpression(p[1]);
          c.setTimeZone(TimeZone.getTimeZone(z));
          Date t = Date.from(after);
          for (int i = 0; i < n && (t = c.getNextValidTimeAfter(t)) != null; i++) out.add(t.toInstant().toString());
        }
      } catch (Exception e) {
        out = List.of("ERR " + e.getMessage());
      }
      System.out.println(line + "|" + String.join(",", out));
    }
  }
}
