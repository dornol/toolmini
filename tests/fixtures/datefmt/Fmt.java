// make.sh 가 씀: patterns.tsv 의 java·sdf 줄을 samples.txt 의 시각마다 Locale.KOREA·Locale.US 로 포맷 (오류는 !오류이름)
import java.nio.file.*;
import java.text.SimpleDateFormat;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;

public class Fmt {
    public static void main(String[] a) throws Exception {
        List<ZonedDateTime> samples = new ArrayList<>();
        for (String s : Files.readAllLines(Path.of("samples.txt"))) if (!s.isBlank()) samples.add(ZonedDateTime.parse(s));
        for (String line : Files.readAllLines(Path.of("patterns.tsv"))) {
            String[] p = line.split("\t", 2);
            if (!p[0].equals("java") && !p[0].equals("sdf")) continue;
            for (Locale loc : new Locale[] { Locale.KOREA, Locale.US }) {
                StringBuilder sb = new StringBuilder(p[0] + "-" + loc.getLanguage() + "\t" + p[1]);
                for (ZonedDateTime z : samples) {
                    String out;
                    try {
                        if (p[0].equals("java")) out = DateTimeFormatter.ofPattern(p[1], loc).format(z);
                        else {
                            SimpleDateFormat f = new SimpleDateFormat(p[1], loc);
                            f.setTimeZone(TimeZone.getTimeZone(z.getZone()));
                            out = f.format(Date.from(z.toInstant()));
                        }
                    } catch (Exception e) { out = "!" + e.getClass().getSimpleName(); }
                    sb.append('\t').append(out);
                }
                System.out.println(sb);
            }
        }
    }
}
