// /g/lines.json 의 문장을 Java 21 String(bytes, charset) 으로 깨뜨린다 (UTF-8·MS949·ISO-8859-1. windows-1252 는 정의 안 된 바이트를 U+FFFD 로) → /out/ref-java.json
import java.nio.charset.Charset;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

public class Ref {
    static String q(String s) {
        if (s == null) return "null";
        var b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20 || (c >= 0x7f && c < 0xa0)) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
    public static void main(String[] a) throws Exception {
        var json = Files.readString(Path.of("/g/lines.json"));
        var m = Pattern.compile("\"((?:[^\"\\\\]|\\\\.)*)\"").matcher(json);
        var lines = new ArrayList<String>();
        while (m.find()) lines.add(m.group(1).replace("\\n", "\n").replace("\\\"", "\"").replace("\\\\", "\\"));
        Map<String, Charset> cs = Map.of("utf-8", Charset.forName("UTF-8"), "cp949", Charset.forName("MS949"), "cp1252", Charset.forName("windows-1252"), "latin1", Charset.forName("ISO-8859-1"));
        String[][] steps = { { "utf-8", "cp949" }, { "cp949", "utf-8" }, { "cp949", "latin1" }, { "utf-8", "latin1" } };
        var out = new StringJoiner(",\n", "{\"corrupt\": [\n", "\n],\n");
        for (var s : lines) {
            var row = new StringJoiner(", ", "{", "}");
            for (var st : steps) row.add(q(st[0] + ">" + st[1]) + ": " + q(new String(s.getBytes(cs.get(st[0])), cs.get(st[1]))));
            out.add(row.toString());
        }
        var bad = new StringJoiner(", ", "\"badCp949\": {", "}}\n");
        for (var h : List.of("b0", "b0a1b0", "c9a1", "fe41", "80", "ff", "a1a1ff41", "81418141c8", "c8fea1")) bad.add(q(h) + ": " + q(new String(HexFormat.of().parseHex(h), cs.get("cp949"))));
        Files.writeString(Path.of("/out/ref-java.json"), out + bad.toString());
        System.out.println("Java " + System.getProperty("java.version"));
    }
}
