import java.util.*;
// 웹 서버처럼: 요청마다 작은 객체 여러 개(대부분 금방 버려짐) + 캐시에 조금씩 남김. leak 이면 캐시를 비우지 않는다
public class Web {
	static final Map<Integer, byte[]> cache = new HashMap<>();
	public static void main(String[] a) throws Exception {
		long end = System.currentTimeMillis() + Long.parseLong(a[0]);
		boolean leak = a.length > 1 && a[1].equals("leak");
		Random r = new Random(7);
		int req = 0;
		while (System.currentTimeMillis() < end) {
			List<byte[]> tmp = new ArrayList<>();
			for (int i = 0; i < 40; i++) tmp.add(new byte[r.nextInt(4096)]);
			if (r.nextInt(10) == 0) cache.put(req, new byte[r.nextInt(2048) + (leak ? 512 : 0)]);
			if (!leak && cache.size() > 20000) cache.clear();
			if (++req % (a.length > 2 ? Integer.parseInt(a[2]) : 25) == 0) Thread.sleep(1);
		}
		System.out.println(req + " " + cache.size());
	}
}
