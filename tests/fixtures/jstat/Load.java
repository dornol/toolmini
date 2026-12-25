import java.util.ArrayList;
import java.util.List;

/** jstat 정답용 부하: leak 은 128KB 씩 붙잡아 늘림 (10ms 마다, -Xmx64m 에서 몇 초 안에 OldGen 이 차오름) (OldGen 이 Full GC 뒤에도 안 줄어듦), steady 는 버리는 객체만 만듦 */
public class Load {
	public static void main(String[] a) throws Exception {
		boolean leak = a[0].equals("leak");
		// 붙잡을 128KB 덩어리 수 (기본 2000 = 250MB: -Xmx64m 를 넘겨 OOM 까지). heapinfo 는 Old 가 약 88% 차는 만큼만 준다
		int cap = a.length > 1 ? Integer.parseInt(a[1]) : 2000;
		List<byte[]> keep = new ArrayList<>();
		long sink = 0;
		while (true) {
			for (int i = 0; i < 200; i++) {
				byte[] b = new byte[16 * 1024];
				sink += b.length;
			}
			if (leak && keep.size() < cap) keep.add(new byte[128 * 1024]);
			Thread.sleep(10);
			if (sink < 0) System.out.println(sink);
		}
	}
}
