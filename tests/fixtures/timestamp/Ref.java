// cases.json 을 Java 21 java.time 으로: 나노초, 초·밀리초·마이크로초·나노초 값, UTC·Asia/Seoul ISO(나노초 9자리) → /out/ref-java.json
import java.math.*;
import java.nio.file.*;
import java.time.*;
import java.time.format.*;
import java.util.*;
import java.util.regex.*;

public class Ref {
    static final Map<String, Long> SCALE = Map.of("s", 1_000_000_000L, "ms", 1_000_000L, "us", 1_000L, "ns", 1L);
    static final DateTimeFormatter F = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSSSSSSSSXXXXX");
    static String field(String obj, String k) { var m = Pattern.compile("\"" + k + "\": \"([^\"]*)\"").matcher(obj); return m.find() ? m.group(1) : null; }
    public static void main(String[] a) throws Exception {
        var json = Files.readString(Path.of("/fx/cases.json"));
        var m = Pattern.compile("\\{ \"input\"[^}]*\\}").matcher(json);
        var out = new StringJoiner(",\n", "[\n", "\n]\n");
        while (m.find()) {
            var c = m.group();
            var input = field(c, "input"); var iso = field(c, "iso"); var unit = field(c, "unit"); var zone = field(c, "zone");
            BigInteger ns;
            if (iso == null) ns = new BigDecimal(input).multiply(BigDecimal.valueOf(SCALE.get(unit))).setScale(0, RoundingMode.DOWN).toBigIntegerExact();
            else {
                Instant t;
                try { t = OffsetDateTime.parse(iso).toInstant(); }
                catch (DateTimeParseException e) { t = iso.length() == 10 ? LocalDate.parse(iso).atStartOfDay(ZoneId.of(zone)).toInstant() : LocalDateTime.parse(iso).atZone(ZoneId.of(zone)).toInstant(); }
                ns = BigInteger.valueOf(t.getEpochSecond()).multiply(BigInteger.valueOf(1_000_000_000L)).add(BigInteger.valueOf(t.getNano()));
            }
            var units = new StringJoiner(", ");
            for (var u : List.of("s", "ms", "us", "ns")) {
                var v = new BigDecimal(ns).divide(BigDecimal.valueOf(SCALE.get(u))).stripTrailingZeros();
                units.add("\"" + u + "\": \"" + (v.scale() < 0 ? v.setScale(0) : v).toPlainString() + "\"");
            }
            var inst = Instant.ofEpochSecond(0, 0).plusNanos(0);
            var secs = ns.divide(BigInteger.valueOf(1_000_000_000L)); var nano = ns.mod(BigInteger.valueOf(1_000_000_000L));
            if (ns.signum() < 0 && nano.signum() != 0) secs = secs.subtract(BigInteger.ONE);
            inst = Instant.ofEpochSecond(secs.longValueExact(), nano.longValueExact());
            out.add("{\"input\": \"" + input + "\", \"ns\": \"" + ns + "\", " + units + ", \"utc\": \"" + F.format(inst.atZone(ZoneOffset.UTC)) + "\", \"seoul\": \"" + F.format(inst.atZone(ZoneId.of("Asia/Seoul"))) + "\"}");
        }
        Files.writeString(Path.of("/out/ref-java.json"), out.toString());
        System.out.println("Java " + System.getProperty("java.version") + ", tzdata " + java.time.zone.ZoneRulesProvider.getVersions("Asia/Seoul").lastKey());
    }
}
