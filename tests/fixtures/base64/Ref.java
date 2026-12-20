// cases.json 의 Base64 입력을 Java 21 Base64 디코더(공백·줄바꿈을 빼고 = 를 채운 뒤 표준·URL-safe, 그리고 MIME 디코더 그대로)로 읽는다 → /out/ref-java.json
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

public class Ref {
    static String q(String s) { return s == null ? "null" : "\"" + s + "\""; }
    static String tryDec(Base64.Decoder d, String s) {
        try { return HexFormat.of().formatHex(d.decode(s)); } catch (IllegalArgumentException e) { return null; }
    }
    public static void main(String[] a) throws Exception {
        var json = Files.readString(Path.of("/fx/cases.json"));
        var arr = json.substring(json.indexOf("\"decode\""));
        var m = Pattern.compile("\"((?:[^\"\\\\]|\\\\.)*)\"").matcher(arr.substring(arr.indexOf('[')));
        var out = new StringJoiner(",\n", "{\n", "\n}\n");
        while (m.find()) {
            var raw = m.group(1);
            var s = raw.replace("\\n", "\n").replace("\\r", "\r");
            var bare = s.replaceAll("\\s+", "");
            var padded = bare;
            while (padded.length() % 4 != 0 && padded.length() % 4 != 1) padded += "=";
            out.add(q(raw) + ": {\"std\": " + q(tryDec(Base64.getDecoder(), padded)) + ", \"url\": " + q(tryDec(Base64.getUrlDecoder(), padded)) + ", \"mime\": " + q(tryDec(Base64.getMimeDecoder(), s)) + "}");
        }
        Files.writeString(Path.of("/out/ref-java.json"), out.toString());
        System.out.println("Java " + System.getProperty("java.version"));
    }
}
