package test.app;

import jakarta.annotation.PostConstruct;
import jakarta.validation.constraints.NotBlank;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.stereotype.Service;
import org.springframework.validation.annotation.Validated;

/** 시작 실패 상황. --spring.profiles.active=<이름> 으로 켠다 (../make.sh) */
public class Scenarios {
    public interface PaymentGateway { String pay(); }
    public interface MailSender { void send(); }

    // 같은 타입 빈 둘
    @Component @Profile("twobeans") static class TossGateway implements PaymentGateway { public String pay() { return "toss"; } }
    @Component @Profile("twobeans") static class KakaoGateway implements PaymentGateway { public String pay() { return "kakao"; } }
    @Service @Profile("twobeans") static class OrderService { OrderService(PaymentGateway gateway) {} }

    // 구현이 없는 빈
    @Service @Profile("missingbean") static class NoticeService { NoticeService(MailSender sender) {} }

    // 순환 참조
    @Service @Profile("cycle") static class UserService { UserService(TeamService teams) {} }
    @Service @Profile("cycle") static class TeamService { TeamService(UserService users) {} }

    // 같은 이름 빈
    @Configuration @Profile("override") static class ClockConfigA { @Bean java.time.Clock appClock() { return java.time.Clock.systemUTC(); } }
    @Configuration @Profile("override") static class ClockConfigB { @Bean java.time.Clock appClock() { return java.time.Clock.systemDefaultZone(); } }

    // 없는 설정 값
    @Component @Profile("placeholder") static class TokenClient { TokenClient(@Value("${app.api.secret}") String secret) {} }

    // 설정 검증·형 변환
    @ConfigurationProperties("app.upload") @Validated
    public record UploadProperties(@NotBlank String dir, Integer maxFiles) {}

    // 시작이 느린 빈
    @Component @Profile("slow") static class CacheWarmer {
        @PostConstruct void warm() throws InterruptedException { Thread.sleep(2500); }
    }
    @Component @Profile("slow") static class ReportLoader {
        @PostConstruct void load() throws InterruptedException { Thread.sleep(800); }
    }
}
