// Java java.util.zip.ZipFile 로 zip 을 열어 항목마다 이름·크기·CRC·방식·수정 시각·SHA-256 을 TSV 로 찍는다
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.zip.*;

public class ZipCheck {
    public static void main(String[] args) throws Exception {
        for (var f : args) {
            try (var z = new ZipFile(f)) {
                for (var e : java.util.Collections.list(z.entries())) {
                    var md = MessageDigest.getInstance("SHA-256");
                    try (var in = z.getInputStream(e)) { md.update(in.readAllBytes()); }
                    System.out.println(Path.of(f).getFileName() + "\t" + e.getName() + "\t" + e.getSize() + "\t" + Long.toHexString(e.getCrc()) + "\t" + e.getMethod() + "\t" + e.getTimeLocal() + "\t" + HexFormat.of().formatHex(md.digest()));
                }
            } catch (Exception ex) {
                System.out.println(Path.of(f).getFileName() + "\tERROR\t" + ex);
            }
        }
    }
}
