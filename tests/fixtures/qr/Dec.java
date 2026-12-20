// ZXing(core·javase 3.5.3) 으로 /g/<id>.png·<id>.svg.png 를 읽어 글과 ResultParser 해석 결과를 /out/zxing.json 에 쓴다
import com.google.zxing.*;
import com.google.zxing.client.j2se.BufferedImageLuminanceSource;
import com.google.zxing.client.result.*;
import com.google.zxing.common.HybridBinarizer;
import javax.imageio.ImageIO;
import java.nio.file.*;
import java.util.*;

public class Dec {
    static String q(String s) {
        if (s == null) return "null";
        var b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
    static String arr(String[] a) {
        if (a == null) return "null";
        var j = new StringJoiner(", ", "[", "]");
        for (var s : a) j.add(q(s));
        return j.toString();
    }

    public static void main(String[] args) throws Exception {
        var out = new StringJoiner(",\n", "{\n", "\n}\n");
        for (var line : Files.readAllLines(Path.of("/g/cases.tsv"))) {
            var id = line.split("\t")[0];
            for (var suffix : new String[] { ".png", ".svg.png" }) {
                var key = id + suffix;
                String body;
                try {
                    var img = ImageIO.read(Path.of("/g", key).toFile());
                    var bmp = new BinaryBitmap(new HybridBinarizer(new BufferedImageLuminanceSource(img)));
                    var hints = new EnumMap<DecodeHintType, Object>(DecodeHintType.class);
                    hints.put(DecodeHintType.POSSIBLE_FORMATS, List.of(BarcodeFormat.QR_CODE));
                    var r = new MultiFormatReader().decode(bmp, hints);
                    var p = ResultParser.parseResult(r);
                    var f = new StringJoiner(", ", "{", "}");
                    f.add("\"type\": " + q(p.getType().toString()));
                    if (p instanceof WifiParsedResult w) {
                        f.add("\"ssid\": " + q(w.getSsid())).add("\"password\": " + q(w.getPassword())).add("\"auth\": " + q(w.getNetworkEncryption())).add("\"hidden\": " + w.isHidden());
                    } else if (p instanceof AddressBookParsedResult a) {
                        f.add("\"names\": " + arr(a.getNames())).add("\"org\": " + q(a.getOrg())).add("\"title\": " + q(a.getTitle())).add("\"phones\": " + arr(a.getPhoneNumbers()))
                         .add("\"emails\": " + arr(a.getEmails())).add("\"urls\": " + arr(a.getURLs())).add("\"addresses\": " + arr(a.getAddresses())).add("\"note\": " + q(a.getNote()));
                    } else if (p instanceof EmailAddressParsedResult e) {
                        f.add("\"tos\": " + arr(e.getTos())).add("\"subject\": " + q(e.getSubject())).add("\"body\": " + q(e.getBody()));
                    } else if (p instanceof SMSParsedResult s) {
                        f.add("\"numbers\": " + arr(s.getNumbers())).add("\"body\": " + q(s.getBody()));
                    } else if (p instanceof TelParsedResult t) {
                        f.add("\"number\": " + q(t.getNumber()));
                    }
                    body = "{\"text\": " + q(r.getText()) + ", \"parsed\": " + f + "}";
                } catch (NotFoundException e) {
                    body = "{\"error\": " + q(e.getClass().getSimpleName()) + "}";
                }
                out.add(" " + q(key) + ": " + body);
            }
        }
        Files.writeString(Path.of("/out/zxing.json"), out.toString());
    }
}
