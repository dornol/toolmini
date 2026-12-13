// 힙 히스토그램 고정 자료용: 세션 캐시가 지워지지 않고 계속 쌓이는 프로그램.
// 단계마다 "PHASE n" 을 찍고 기다린다 (make.sh 가 그때 jmap·jcmd 로 히스토그램을 뜬다).
package demo.shop;

import java.util.*;
import java.util.concurrent.*;

public class Leak {
	static final class Session {
		final String id;
		final byte[] payload;
		final List<String> attributes = new ArrayList<>();
		final long createdAt = System.nanoTime();
		Session(String id, int size) {
			this.id = id;
			this.payload = new byte[size];
			for (int i = 0; i < 4; i++) attributes.add("attr-" + id + "-" + i);
		}
	}
	static final class OrderEvent {
		final long orderId;
		final String status;
		OrderEvent(long orderId, String status) { this.orderId = orderId; this.status = status; }
	}
	// 지워지지 않는 캐시
	static final Map<String, Session> SESSIONS = new HashMap<>();
	// 처리되지 않고 쌓이는 큐
	static final Queue<OrderEvent> EVENTS = new ConcurrentLinkedQueue<>();

	static void phase(int n) throws Exception {
		System.out.println("PHASE " + n);
		System.out.flush();
		Thread.sleep(6000);
	}

	public static void main(String[] args) throws Exception {
		List<int[]> steady = new ArrayList<>();
		for (int i = 0; i < 2000; i++) steady.add(new int[16]);
		phase(1);
		long id = 0;
		for (int r = 0; r < 2; r++) {
			for (int i = 0; i < 40000; i++) {
				String k = "s" + (id++);
				SESSIONS.put(k, new Session(k, 512));
				EVENTS.add(new OrderEvent(id, i % 3 == 0 ? "PAID" : "CREATED"));
			}
			phase(r + 2);
		}
		System.out.println(steady.size() + SESSIONS.size() + EVENTS.size());
	}
}
