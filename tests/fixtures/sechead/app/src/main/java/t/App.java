package t;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.SpringBootVersion;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Profile;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.SpringSecurityCoreVersion;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.*;

/**
 * 프로필 plain: Spring Security 기본 헤더 (모두 허용만 켬). custom: 화면이 만든 SecurityHeadersConfig + 세션 쿠키 설정 (gen.mjs)
 * 띄운 뒤 스스로 요청을 보내 응답 헤더를 /out/<NAME>.<프로필>.txt 에 (curl -i 꼴, 요청마다 "### 이름" 줄)
 */
@SpringBootApplication
@RestController
public class App {
	public static void main(String[] a) throws Exception {
		ConfigurableApplicationContext ctx = SpringApplication.run(App.class, a);
		String profile = ctx.getEnvironment().getActiveProfiles()[0];
		String port = ctx.getEnvironment().getProperty("local.server.port");
		HttpClient c = HttpClient.newHttpClient();
		StringBuilder sb = new StringBuilder();
		String[][] reqs = { { "http", "/" }, { "https", "/" }, { "https", "/missing" } };
		for (String[] r : reqs) {
			HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + r[1]));
			// nginx 뒤에서 https 로 받은 것처럼 (server.forward-headers-strategy=native)
			if (r[0].equals("https")) b.header("X-Forwarded-Proto", "https");
			HttpResponse<String> res = c.send(b.build(), HttpResponse.BodyHandlers.ofString());
			sb.append("### ").append(r[0]).append(' ').append(r[1]).append('\n').append("HTTP/1.1 ").append(res.statusCode()).append('\n');
			res.headers().map().entrySet().stream().sorted(Map.Entry.comparingByKey()).filter(e -> !List.of("date", "content-length", "keep-alive", "connection").contains(e.getKey())).forEach(e -> e.getValue().forEach(v -> sb.append(e.getKey()).append(": ").append(v.replaceAll("JSESSIONID=[0-9A-F]+", "JSESSIONID=X")).append('\n')));
			sb.append('\n');
		}
		Files.writeString(Path.of("/out/" + System.getenv("NAME") + "." + profile + ".txt"), sb.toString());
		Files.writeString(Path.of("/out/" + System.getenv("NAME") + ".version.txt"), "Spring Boot " + SpringBootVersion.getVersion() + " · Spring Security " + SpringSecurityCoreVersion.getVersion());
		System.exit(SpringApplication.exit(ctx));
	}

	@GetMapping("/")
	String home(HttpServletRequest req) {
		req.getSession(true);
		return "ok";
	}

	@Bean
	@Profile("plain")
	SecurityFilterChain plain(HttpSecurity http) throws Exception {
		http.authorizeHttpRequests(a -> a.anyRequest().permitAll());
		return http.build();
	}
}
