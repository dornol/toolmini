// url.ts 기준값: cases.json 을 Java URLEncoder·URLDecoder 로 (UTF-8·EUC-KR·MS949). JSON 을 직접 쓴다 (라이브러리 없이)
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class Ref {
    static List<String> arr(String json, String key) {
        Matcher m = Pattern.compile("\"" + key + "\":\\s*\\[(.*?)\\]\\s*[,}]", Pattern.DOTALL).matcher(json);
        m.find();
        List<String> out = new ArrayList<>();
        Matcher s = Pattern.compile("\"((?:[^\"\\\\]|\\\\.)*)\"").matcher(m.group(1));
        while (s.find()) out.add(unesc(s.group(1)));
        return out;
    }
    static String unesc(String s) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c != '\\') { b.append(c); continue; }
            char n = s.charAt(++i);
            switch (n) {
                case 'n': b.append('\n'); break;
                case 't': b.append('\t'); break;
                case 'u': b.append((char) Integer.parseInt(s.substring(i + 1, i + 5), 16)); i += 4; break;
                default: b.append(n);
            }
        }
        return b.toString();
    }
    static String esc(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
    public static void main(String[] a) throws Exception {
        String json = Files.readString(Path.of(a[0]));
        StringBuilder o = new StringBuilder("{\"java\": " + esc(System.getProperty("java.version")));
        for (String part : new String[] { "form", "decodePlus" }) {
            o.append(",\n ").append(esc(part)).append(": {");
            String sep = "";
            for (String cs : new String[] { "utf-8", "euc-kr", "cp949" }) {
                String jcs = cs.equals("cp949") ? "MS949" : cs.toUpperCase();
                o.append(sep).append("\n  ").append(esc(cs)).append(": {");
                sep = ",";
                String sep2 = "";
                for (String s : arr(json, part.equals("form") ? "encode" : "decode")) {
                    String v;
                    try {
                        v = esc(part.equals("form") ? URLEncoder.encode(s, jcs) : URLDecoder.decode(s, jcs));
                    } catch (IllegalArgumentException e) {
                        v = "{\"error\": " + esc(e.getClass().getSimpleName()) + "}";
                    }
                    o.append(sep2).append("\n   ").append(esc(s)).append(": ").append(v);
                    sep2 = ",";
                }
                o.append("}");
            }
            o.append("}");
        }
        System.out.println(o.append("}"));
    }
}
