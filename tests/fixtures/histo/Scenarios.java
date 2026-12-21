// 힙 히스토그램 비교(histo.ts)가 누수가 아닌 것을 누수로, 누수를 아닌 것으로 보지 않는지 볼 시나리오.
// java demo.shop.Scenarios <모드>: 단계마다 "PHASE n" 을 찍고 기다린다 (scenarios.sh 가 그때 히스토그램을 뜬다)
//   steady    임시 객체만 많이 만들고 버림, 크기 고정 LRU 캐시 (누수 없음)
//   plateau   1단계 뒤에 상품 캐시를 한 번 채우고 그 뒤로는 그대로 (처음 한 구간만 늚)
//   jdkleak   Map<String, byte[]> 에 넣기만 함 (JDK 타입만 쌓임)
//   listener  리스너 목록에 등록만 하고 해제하지 않음 (ArrayList 하나에 앱 객체가 쌓임)
package demo.shop;

import java.util.*;

public class Scenarios {
	record Order(long id, String status, double amount) {}
	static final class PriceListener { final long id; final String topic; PriceListener(long id) { this.id = id; this.topic = "price-" + (id % 7); } }
	static final class Product { final long id; final String name; final byte[] image; Product(long id) { this.id = id; this.name = "p" + id; this.image = new byte[256]; } }

	static final Map<String, byte[]> BLOBS = new HashMap<>();
	static final List<PriceListener> LISTENERS = new ArrayList<>();
	static final Map<Long, Product> CATALOG = new HashMap<>();
	static final LinkedHashMap<Long, Order> LRU = new LinkedHashMap<>(16, 0.75f, true) {
		protected boolean removeEldestEntry(Map.Entry<Long, Order> e) { return size() > 5000; }
	};
	static volatile long sink;

	static void phase(int n) throws Exception {
		System.out.println("PHASE " + n);
		System.out.flush();
		Thread.sleep(4000);
	}

	/** 버려지는 객체를 많이 만든다 (live 가 아닌 히스토그램에는 쓰레기로 보임) */
	static void churn(Random r, int n) {
		for (int i = 0; i < n; i++) {
			Order o = new Order(r.nextInt(1_000_000), r.nextBoolean() ? "PAID" : "NEW", r.nextDouble());
			LRU.put(o.id(), o);
			sink += new StringBuilder("tmp-").append(i).toString().length() + new int[r.nextInt(64)].length;
		}
	}

	public static void main(String[] args) throws Exception {
		String mode = args[0];
		Random r = new Random(42);
		churn(r, 50_000);
		for (int ph = 1; ph <= 4; ph++) {
			phase(ph);
			churn(r, 200_000);
			// plateau: 첫 단계 뒤에 한 번만 채우고 그대로
			if (mode.equals("plateau") && ph == 1) for (long i = 0; i < 30_000; i++) CATALOG.put(i, new Product(i));
			for (int i = 0; i < 20_000; i++) {
				long k = (long) ph * 1_000_000 + i;
				if (mode.equals("jdkleak")) BLOBS.put("img-" + k, new byte[128]);
				if (mode.equals("listener")) LISTENERS.add(new PriceListener(k));
			}
		}
		System.out.println(sink + BLOBS.size() + LISTENERS.size() + CATALOG.size());
	}
}
