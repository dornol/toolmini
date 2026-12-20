// time.ts 기준 (Java ZonedDateTime): cases.json 의 epoch→벽시계, 벽시계→epoch(LocalDateTime.atZone: 겹치면 앞쪽, 없으면 앞으로 밂)
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.regex.*;

public class Ref {
    public static void main(String[] a) throws Exception {
        var json = Files.readString(Path.of(a[0]));
        var sb = new StringBuilder("{\"instants\": [");
        var ins = json.substring(json.indexOf("\"instants\""), json.indexOf("\"walls\""));
        var m = Pattern.compile("\\[\"([^\"]+)\", (-?\\d+)\\]").matcher(ins);
        boolean first = true;
        while (m.find()) {
            var l = Instant.ofEpochMilli(Long.parseLong(m.group(2))).atZone(ZoneId.of(m.group(1)));
            if (!first) sb.append(", ");
            first = false;
            sb.append(String.format("{\"date\": \"%04d-%02d-%02d\", \"time\": \"%02d:%02d:%02d.%03d\", \"weekday\": %d, \"offsetSec\": %d}",
                l.getYear(), l.getMonthValue(), l.getDayOfMonth(), l.getHour(), l.getMinute(), l.getSecond(), l.getNano() / 1_000_000,
                l.getDayOfWeek().getValue() % 7, l.getOffset().getTotalSeconds()));
        }
        sb.append("], \"walls\": [");
        var ws = json.substring(json.indexOf("\"walls\""));
        m = Pattern.compile("\\[\"([^\"]+)\", (-?\\d+), (\\d+), (\\d+), (\\d+), (\\d+), (\\d+)\\]").matcher(ws);
        first = true;
        while (m.find()) {
            var l = LocalDateTime.of(Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)), Integer.parseInt(m.group(4)), Integer.parseInt(m.group(5)), Integer.parseInt(m.group(6)), Integer.parseInt(m.group(7)));
            if (!first) sb.append(", ");
            first = false;
            sb.append(l.atZone(ZoneId.of(m.group(1))).toInstant().toEpochMilli());
        }
        Files.writeString(Path.of(a[1]), sb.append("]}\n").toString());
        System.out.println("java " + System.getProperty("java.runtime.version") + " / tzdata " + java.time.zone.ZoneRulesProvider.getVersions("UTC").lastKey());
    }
}
