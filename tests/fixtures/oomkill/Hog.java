import java.util.ArrayList;
import java.util.List;

/** OOM killer 정답용: 힙에 1MiB 씩 잡고 다 써서 RSS 를 키운다 (-Xmx 가 컨테이너 한도보다 크면 커널이 죽인다) */
public class Hog {
	public static void main(String[] a) throws Exception {
		List<byte[]> keep = new ArrayList<>();
		while (true) {
			byte[] b = new byte[1024 * 1024];
			for (int i = 0; i < b.length; i += 4096) b[i] = 1;
			keep.add(b);
			Thread.sleep(2);
		}
	}
}
