// /w/cases.json 을 Java 21 로: Double·Float.toString, ByteBuffer 정수(BE·LE), String.getBytes(UTF-16BE·LE·UTF-8·ISO-8859-1), new byte[] 리터럴을 컴파일해 값 읽기
// 결과는 /out/ref-java.tsv (종류 \t 입력 \t 출력)
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

public class Ref {
    static String hex(byte[] b) { var s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }
    public static void main(String[] a) throws Exception {
        var j = Files.readString(Path.of("/w/cases.json"));
        var out = new StringBuilder();
        var arr = Pattern.compile("\"(f64|f32)\":\\[([^\\]]*)\\]").matcher(j);
        while (arr.find()) for (var h : arr.group(2).replace("\"", "").split(",")) {
            if (arr.group(1).equals("f64")) out.append("f64\t").append(h).append('\t').append(Double.toString(Double.longBitsToDouble(Long.parseUnsignedLong(h, 16)))).append('\n');
            else out.append("f32\t").append(h).append('\t').append(Float.toString(Float.intBitsToFloat(Integer.parseUnsignedInt(h, 16)))).append('\n');
        }
        var ints = Pattern.compile("\\[\"(u?int\\d+)\",\"(-?\\d+)\"\\]").matcher(j);
        while (ints.find()) {
            var t = ints.group(1); var v = new java.math.BigInteger(ints.group(2));
            int n = Integer.parseInt(t.replaceAll("\\D", "")) / 8;
            for (var o : new ByteOrder[] { ByteOrder.BIG_ENDIAN, ByteOrder.LITTLE_ENDIAN }) {
                var bb = ByteBuffer.allocate(8).order(o);
                long lv = v.longValue(); // 2의 보수 하위 64비트
                switch (n) { case 1 -> bb.put((byte) lv); case 2 -> bb.putShort((short) lv); case 4 -> bb.putInt((int) lv); default -> bb.putLong(lv); }
                out.append("int\t").append(t).append(' ').append(v).append(' ').append(o == ByteOrder.BIG_ENDIAN ? "BE" : "LE").append('\t').append(hex(Arrays.copyOf(bb.array(), n))).append('\n');
            }
        }
        out.append(Files.readString(Path.of("/w/texts.tsv")).lines().map(l -> {
            var s = new String(HexFormat.of().parseHex(l), StandardCharsets.UTF_8);
            return "text\t" + l + "\t" + hex(s.getBytes(StandardCharsets.UTF_16BE)) + " " + hex(s.getBytes(StandardCharsets.UTF_16LE)) + " " + hex(s.getBytes(StandardCharsets.UTF_8));
        }).reduce("", (x, y) -> x + y + "\n"));
        Files.writeString(Path.of("/out/ref-java.tsv"), out.toString());
        System.out.println("java " + System.getProperty("java.version"));
    }
}
