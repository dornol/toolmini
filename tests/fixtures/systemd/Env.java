import java.nio.file.*;
import java.util.*;

// 받은 인자와 환경 변수(T_ 로 시작)를 /opt/myapp/out/<이름>.txt 에 적고, systemctl stop 까지 기다린다 (SIGTERM 이면 JVM 은 143 으로 끝남)
public class Env {
	public static void main(String[] a) throws Exception {
		StringBuilder b = new StringBuilder();
		for (String s : a) b.append("arg\t").append(s.replace("\n", "\\n")).append('\n');
		new TreeMap<>(System.getenv()).forEach((k, v) -> { if (k.startsWith("T_")) b.append("env\t").append(k).append('=').append(v.replace("\n", "\\n")).append('\n'); });
		b.append("user\t").append(System.getProperty("user.name")).append('\n');
		Files.writeString(Path.of("/opt/myapp/out/" + System.getenv("T_NAME") + ".txt"), b.toString());
		Thread.sleep(Long.MAX_VALUE);
	}
}
