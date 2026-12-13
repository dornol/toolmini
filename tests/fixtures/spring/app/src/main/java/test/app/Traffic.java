package test.app;

import java.net.SocketTimeoutException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * 운영 중 로그 시험용 (../../applog/make.sh): --spring.profiles.active=traffic 으로 켜고 요청을 보내면
 * 주문 처리 INFO, 결제 재시도 WARN, 외부 API 시간 초과(원인 사슬), DB 중복 키, NPE 같은 흔한 로그가 남는다.
 */
@Profile("traffic")
public class Traffic {

    /** 외부 결제사 호출 실패 */
    public static class PaymentException extends RuntimeException {
        public PaymentException(String message, Throwable cause) { super(message, cause); }
    }

    @Service
    @Profile("traffic")
    static class PaymentClient {
        private static final Logger log = LoggerFactory.getLogger(PaymentClient.class);
        private final AtomicInteger calls = new AtomicInteger();

        String pay(long orderId, int amount) {
            int n = calls.incrementAndGet();
            if (amount > 100_000) {
                for (int attempt = 1; attempt <= 2; attempt++) log.warn("Payment gateway slow, retry {}/2 for order {} (amount={})", attempt, orderId, amount);
                try {
                    throw new SocketTimeoutException("Read timed out");
                } catch (SocketTimeoutException e) {
                    throw new PaymentException("Payment failed for order " + orderId, e);
                }
            }
            return "pay-" + n;
        }
    }

    @Service
    @Profile("traffic")
    static class OrderService {
        private static final Logger log = LoggerFactory.getLogger(OrderService.class);
        private final PaymentClient payments;
        private final JdbcTemplate jdbc;
        private final Map<Long, String> coupons = new ConcurrentHashMap<>(Map.of(1L, "WELCOME"));

        OrderService(PaymentClient payments, JdbcTemplate jdbc) { this.payments = payments; this.jdbc = jdbc; }

        String place(long orderId, long userId, int amount) {
            log.info("Placing order {} for user {} (amount={})", orderId, userId, amount);
            String payId = payments.pay(orderId, amount);
            log.info("Order {} paid: {}", orderId, payId);
            return payId;
        }

        String coupon(long userId) {
            // 쿠폰이 없는 사용자는 NPE (흔한 실수)
            return coupons.get(userId).toLowerCase();
        }

        /** DB 커넥션을 잡은 채 오래 걸리는 작업: 동시에 여럿 오면 Hikari 풀이 바닥난다 (../../metrics/make.sh) */
        @org.springframework.transaction.annotation.Transactional(readOnly = true)
        long report() throws InterruptedException {
            Long n = jdbc.queryForObject("select count(*) from item", Long.class);
            Thread.sleep(1500);
            return n == null ? 0 : n;
        }

        /** 같은 id 로 두 번 넣으면 DB 중복 키 (DuplicateKeyException) */
        int saveItem(long id, String name) {
            log.debug("insert item {}", id);
            return jdbc.update("insert into item (id, name, price) values (?, ?, ?)", id, name, 1000);
        }
    }

    @RestController
    @RequestMapping("/api/orders")
    @Profile("traffic")
    static class OrderController {
        private static final Logger log = LoggerFactory.getLogger(OrderController.class);
        private final OrderService orders;

        OrderController(OrderService orders) { this.orders = orders; }

        @PostMapping("/{id}")
        String place(@PathVariable long id, @RequestParam long user, @RequestParam int amount) {
            try {
                return orders.place(id, user, amount);
            } catch (PaymentException e) {
                log.error("Order {} failed", id, e);
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "payment failed");
            }
        }

        @GetMapping("/coupon")
        String coupon(@RequestParam long user) { return orders.coupon(user); }

        @PostMapping("/items/{id}")
        int item(@PathVariable long id, @RequestParam String name) { return orders.saveItem(id, name); }

        @GetMapping("/report")
        long report() throws InterruptedException { return orders.report(); }

        @GetMapping("/slow")
        String slow() throws InterruptedException {
            Thread.sleep(1200);
            log.warn("Slow request: GET /api/orders/slow took 1200 ms");
            return "ok";
        }
    }
}
