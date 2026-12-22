// Java: BigInteger.toString(radix), 64비트 안이면 Long.toString(v, radix)·Long.toHexString·toBinaryString(2의 보수)도 같은지
import java.math.BigInteger;
import java.nio.file.*;
import java.util.*;
public class Ref {
  public static void main(String[] a) throws Exception {
    List<String> vals = Files.readAllLines(Paths.get(a[0]));
    int[] bases = {2, 3, 7, 8, 10, 16, 32, 36};
    StringBuilder sb = new StringBuilder("[");
    for (int i = 0; i < vals.size(); i++) {
      BigInteger v = new BigInteger(vals.get(i));
      sb.append(i > 0 ? ",\n" : "\n").append(" {\"to\": {");
      for (int j = 0; j < bases.length; j++) sb.append(j > 0 ? ", " : "").append("\"" + bases[j] + "\": \"" + v.toString(bases[j]) + "\"");
      sb.append("}");
      if (v.bitLength() < 64) {
        long l = v.longValue();
        for (int b : bases) if (!Long.toString(l, b).equals(v.toString(b))) throw new RuntimeException("Long.toString " + l + " " + b);
        sb.append(", \"hex64\": \"" + Long.toHexString(l) + "\", \"bin64\": \"" + Long.toBinaryString(l) + "\", \"unsigned64\": \"" + Long.toUnsignedString(l) + "\"");
        if (l >= Integer.MIN_VALUE && l <= Integer.MAX_VALUE) sb.append(", \"hex32\": \"" + Integer.toHexString((int) l) + "\", \"unsigned32\": \"" + Integer.toUnsignedString((int) l) + "\"");
      }
      sb.append("}");
    }
    System.out.println(sb.append("\n]"));
  }
}
