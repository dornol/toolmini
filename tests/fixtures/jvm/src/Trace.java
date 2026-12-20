package com.acme.order;

import java.io.Closeable;
import java.io.IOException;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.Arrays;
import java.util.List;

/** 상황별 예외 출력 (Java 8 문법). 인자: 상황 이름. 결과는 stderr (printStackTrace·잡히지 않은 예외) */
public class Trace {
	interface Repo { String find(String id); }

	static class Db implements Closeable {
		public void close() throws IOException { throw new IOException("연결 닫기 실패"); }
		void query() throws IOException { throw new IOException("쿼리 실패: timeout"); }
	}

	static void dao(String id) { throw new IllegalArgumentException("주문 없음: " + id); }
	static void service(String id) {
		try { dao(id); } catch (IllegalArgumentException e) { throw new IllegalStateException("주문 처리 실패", e); }
	}
	static void controller(String id) {
		try { service(id); } catch (IllegalStateException e) { throw new RuntimeException("요청 실패 /orders/" + id, e); }
	}
	static int a(int n) { return b(n + 1) + 1; }
	static int b(int n) { return a(n + 1) + 1; }

	public static void main(String[] args) throws Exception {
		String s = args[0];
		if (s.equals("causes")) {
			try { controller("A-1"); } catch (RuntimeException e) { e.printStackTrace(); }
		} else if (s.equals("suppressed")) {
			try (Db db = new Db()) { db.query(); } catch (IOException e) {
				new RuntimeException("저장 실패", e).printStackTrace();
			}
		} else if (s.equals("circular")) {
			Exception x = new Exception("바깥");
			Exception y = new Exception("안쪽");
			x.initCause(y);
			y.initCause(x);
			x.printStackTrace();
		} else if (s.equals("multiline")) {
			new IllegalStateException("검증 실패:\n - name: 비어 있음\n - age: 음수").printStackTrace();
		} else if (s.equals("uncaught")) {
			Thread t = new Thread(new Runnable() { public void run() { controller("B-2"); } }, "worker-1");
			t.start();
			t.join();
			Object o = null;
			o.toString();
		} else if (s.equals("soe")) {
			try { a(0); } catch (StackOverflowError e) { e.printStackTrace(); }
		} else if (s.equals("proxy")) {
			final Repo real = new Repo() { public String find(String id) { throw new UnsupportedOperationException("find " + id); } };
			Repo p = (Repo) Proxy.newProxyInstance(Repo.class.getClassLoader(), new Class<?>[] { Repo.class }, new InvocationHandler() {
				public Object invoke(Object proxy, Method m, Object[] a) throws Throwable { return m.invoke(real, a); }
			});
			List<String> ids = Arrays.asList("C-3");
			try { ids.stream().map(id -> p.find(id)).forEach(System.out::println); } catch (RuntimeException e) { e.printStackTrace(); }
		} else if (s.equals("logback")) {
			org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger("com.acme.order.OrderController");
			log.info("주문 시작");
			try { controller("D-4"); } catch (RuntimeException e) { log.error("주문 처리 중 오류", e); }
			try (Db db = new Db()) { db.query(); } catch (IOException e) { log.warn("DB 오류", e); }
			log.info("끝");
		}
	}
}
