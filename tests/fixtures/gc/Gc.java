import java.util.*;
// GC 로그용 부하: 짧게 사는 할당 + 조금씩 남는 객체(old 증가) + 가끔 큰 배열(humongous) + System.gc() 한 번
public class Gc {
	static List<byte[]> keep = new ArrayList<>();
	public static void main(String[] a) throws Exception {
		long end = System.currentTimeMillis() + Long.parseLong(a[0]);
		boolean leak = a.length > 1 && a[1].equals("leak");
		Random r = new Random(1);
		int i = 0;
		while (System.currentTimeMillis() < end) {
			byte[] b = new byte[r.nextInt(64 * 1024)];
			if (r.nextInt(100) < 3) keep.add(b);
			if (!leak && keep.size() > 3000) keep.subList(0, 1500).clear();
			if (++i % 20000 == 0) keep.add(new byte[4 * 1024 * 1024]);
			if (i == 200000) System.gc();
		}
		System.out.println("done " + i + " kept " + keep.size());
	}
}
