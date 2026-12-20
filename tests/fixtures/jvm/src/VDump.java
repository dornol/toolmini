package com.acme.app;

import java.util.concurrent.Executors;
import java.util.concurrent.locks.ReentrantLock;

/** JDK 21+: 가상 스레드 (jcmd Thread.dump_to_file 용) */
public class VDump {
	static final ReentrantLock LOCK = new ReentrantLock();
	public static void main(String[] args) throws Exception {
		var ex = Executors.newVirtualThreadPerTaskExecutor();
		LOCK.lock();
		for (int i = 0; i < 3; i++) ex.submit(() -> { LOCK.lock(); LOCK.unlock(); });
		for (int i = 0; i < 2; i++) ex.submit(() -> { Thread.sleep(600_000); return null; });
		Thread.sleep(500);
		System.out.println("READY");
		Thread.sleep(600_000);
	}
}
