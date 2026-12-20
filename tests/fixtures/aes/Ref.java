// Java Cipher 로 raw.tsv 사례를 암호화해 {id: 암호문 hex} 를 쓴다. 사용: java Ref.java raw.tsv out.json
import javax.crypto.Cipher;
import javax.crypto.spec.*;
import java.nio.file.*;
import java.util.*;

public class Ref {
    static byte[] h(String s) {
        if (s.equals("-")) return new byte[0];
        return HexFormat.of().parseHex(s);
    }

    public static void main(String[] a) throws Exception {
        var sb = new StringBuilder("{\n");
        var lines = Files.readAllLines(Path.of(a[0]));
        for (int n = 0; n < lines.size(); n++) {
            var f = lines.get(n).split("\t", -1);
            String id = f[0], mode = f[1];
            byte[] key = h(f[2]), iv = h(f[3]), aad = h(f[4]), pt = h(f[6]);
            boolean padding = f[5].equals("1");
            Cipher c;
            switch (mode) {
                case "gcm" -> { c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv)); }
                case "chacha20-poly1305" -> { c = Cipher.getInstance("ChaCha20-Poly1305"); c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "ChaCha20"), new IvParameterSpec(iv)); }
                case "cbc" -> { c = Cipher.getInstance("AES/CBC/" + (padding ? "PKCS5Padding" : "NoPadding")); c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv)); }
                case "ctr" -> { c = Cipher.getInstance("AES/CTR/NoPadding"); c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv)); }
                case "ecb" -> { c = Cipher.getInstance("AES/ECB/" + (padding ? "PKCS5Padding" : "NoPadding")); c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES")); }
                default -> throw new IllegalArgumentException(mode);
            }
            if (aad.length > 0) c.updateAAD(aad);
            sb.append(" \"").append(id).append("\": \"").append(HexFormat.of().formatHex(c.doFinal(pt))).append('"').append(n < lines.size() - 1 ? ",\n" : "\n");
        }
        Files.writeString(Path.of(a[1]), sb.append("}\n").toString());
        System.out.println("java " + System.getProperty("java.runtime.version"));
    }
}
