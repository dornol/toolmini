// Hibernate CamelCaseToUnderscoresNamingStrategy(Spring Boot 기본)로 이름을 바꾸고, javax.lang.model.SourceVersion 으로 Java 예약어·식별자를 판정한다 → /out/ref-java.json
import javax.lang.model.SourceVersion;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;
import org.hibernate.boot.model.naming.*;

public class Ref {
    static String q(String s) { return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""; }
    static List<String> arr(String json, String key) {
        var m = Pattern.compile("\"" + key + "\":\\s*\\[([^\\]]*)\\]").matcher(json);
        m.find();
        var out = new ArrayList<String>();
        var s = Pattern.compile("\"((?:[^\"\\\\]|\\\\.)*)\"").matcher(m.group(1));
        while (s.find()) out.add(s.group(1));
        return out;
    }
    public static void main(String[] a) throws Exception {
        var json = Files.readString(Path.of("/fx/cases.json"));
        var ns = new CamelCaseToUnderscoresNamingStrategy();
        var out = new StringJoiner(",\n", "{\n", "\n}\n");
        var phys = new StringJoiner(", ", "{", "}");
        for (var f : arr(json, "fields")) phys.add(q(f) + ": " + q(ns.toPhysicalColumnName(Identifier.toIdentifier(f), null).getText()));
        out.add("\"physical\": " + phys);
        var kw = new StringJoiner(", ", "{", "}");
        for (var id : arr(json, "identifiers")) kw.add(q(id) + ": [" + SourceVersion.isKeyword(id, SourceVersion.latest()) + ", " + SourceVersion.isName(id, SourceVersion.latest()) + "]");
        out.add("\"java\": " + kw);
        var all = new StringJoiner(", ", "[", "]");
        // 이 JDK 가 예약어로 보는 것 전부 (a~z 와 _ 로 된 말 가운데)
        for (var w : List.of("abstract","assert","boolean","break","byte","case","catch","char","class","const","continue","default","do","double","else","enum","extends","final","finally","float","for","goto","if","implements","import","instanceof","int","interface","long","native","new","package","private","protected","public","return","short","static","strictfp","super","switch","synchronized","this","throw","throws","transient","try","void","volatile","while","true","false","null","_","var","record","yield","sealed","permits","module","open","exports","when"))
            if (SourceVersion.isKeyword(w, SourceVersion.latest())) all.add(q(w));
        out.add("\"javaKeywords\": " + all);
        Files.writeString(Path.of("/out/ref-java.json"), out.toString());
        System.out.println("java " + System.getProperty("java.version") + ", hibernate " + org.hibernate.Version.getVersionString());
    }
}
