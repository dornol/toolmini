// Java UUID 로 ref-python.json 의 UUID 를 해석해 /out/ref-java.tsv (uuid, version, variant, timestamp(v1만)) 로 쓴다
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

public class Ref {
    public static void main(String[] a) throws Exception {
        var json = Files.readString(Path.of("/out/ref-python.json"));
        var m = Pattern.compile("\"uuid\": \"([0-9a-f-]{36})\"").matcher(json);
        var sb = new StringBuilder();
        while (m.find()) {
            var u = UUID.fromString(m.group(1));
            String ts = "-";
            try { ts = String.valueOf(u.timestamp()); } catch (UnsupportedOperationException e) { }
            sb.append(u).append('\t').append(u.version()).append('\t').append(u.variant()).append('\t').append(ts).append('\n');
        }
        Files.writeString(Path.of("/out/ref-java.tsv"), sb.toString());
        System.out.println("java " + System.getProperty("java.runtime.version"));
    }
}
