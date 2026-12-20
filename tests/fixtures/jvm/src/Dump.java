package com.acme.app;

import java.io.InputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.locks.ReentrantLock;

/** 스레드 덤프용 상태를 만들고 기다린다 (Java 8 문법). 인자: busy | deadlock */
public class Dump {
	static final Object CACHE = new Object();
	static final Object A = new Object(), B = new Object();
	static final ReentrantLock L1 = new ReentrantLock(), L2 = new ReentrantLock();

	static void sleep(long ms) { try { Thread.sleep(ms); } catch (InterruptedException e) { } }
	static Thread start(String name, Runnable r) { Thread t = new Thread(r, name); t.setDaemon(true); t.start(); return t; }

	static void refresh() { synchronized (CACHE) { sleep(600_000); } }
	static void read() { synchronized (CACHE) { } }
	static void lockA() { synchronized (A) { sleep(300); synchronized (B) { } } }
	static void lockB() { synchronized (B) { sleep(300); synchronized (A) { } } }
	static void lock1() { L1.lock(); try { sleep(300); L2.lock(); } finally { L1.unlock(); } }
	static void lock2() { L2.lock(); try { sleep(300); L1.lock(); } finally { L2.unlock(); } }

	public static void main(String[] args) throws Exception {
		if (args[0].equals("busy")) {
			start("cache-refresher", Dump::refresh);
			sleep(200);
			for (int i = 1; i <= 4; i++) start("http-nio-8080-exec-" + i, Dump::read);
			start("event-waiter", () -> { synchronized (B) { try { B.wait(); } catch (InterruptedException e) { } } });
			start("report-sleeper", () -> sleep(600_000));
			ExecutorService pool = Executors.newFixedThreadPool(3);
			for (int i = 0; i < 3; i++) pool.submit(() -> { });
			ServerSocket ss = new ServerSocket(0);
			start("db-reader", () -> {
				try (Socket s = new Socket("127.0.0.1", ss.getLocalPort()); InputStream in = s.getInputStream()) { in.read(); } catch (Exception e) { }
			});
			Socket accepted = ss.accept();
			start("busy-cpu", () -> { long x = 0; while (true) x += System.nanoTime() % 7; });
		} else {
			start("order-tx", Dump::lockA);
			start("stock-tx", Dump::lockB);
			start("pay-lock", Dump::lock1);
			start("refund-lock", Dump::lock2);
		}
		System.out.println("READY");
		sleep(600_000);
	}
}
