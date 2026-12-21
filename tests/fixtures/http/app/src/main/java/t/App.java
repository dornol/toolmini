package t;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.core.Ordered;
import org.springframework.core.SpringVersion;
import org.springframework.core.env.Environment;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandlerImpl;
import org.springframework.security.web.authentication.www.BasicAuthenticationEntryPoint;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.HandlerExceptionResolver;
import org.springframework.web.servlet.ModelAndView;

/**
 * MODE=run: 사례마다 요청을 보내 (상태 코드, 실제로 던져진 예외 클래스)를 기록 → /out/<NAME>.cases.tsv
 *           HttpStatus 상수 → /out/<NAME>.status.tsv, HttpHeaders 상수 → /out/<NAME>.headers.tsv
 * MODE=nohandler: spring.web.resources.add-mappings=false 로 띄워 매핑 없는 URL 만 → /out/<NAME>.nohandler.tsv
 */
@SpringBootApplication
@RestController
public class App {
	/** 요청(X-Case) → 실제로 던져진 예외 (응답 헤더는 sendError 뒤 오류 페이지로 넘어가며 사라지므로 여기에) */
	static final Map<String, String> SEEN = new java.util.concurrent.ConcurrentHashMap<>();

	static void seen(HttpServletRequest req, Exception ex) {
		String k = req.getHeader("X-Case");
		if (k != null) SEEN.putIfAbsent(k, ex.getClass().getSimpleName());
	}

	public static void main(String[] a) {
		SpringApplication app = new SpringApplication(App.class);
		if ("nohandler".equals(System.getenv("MODE"))) app.setDefaultProperties(Map.of("spring.web.resources.add-mappings", "false"));
		ConfigurableApplicationContext ctx = app.run(a);
		System.exit(SpringApplication.exit(ctx));
	}

	public record Dto(@NotBlank String name) {}

	public static class NoConv {
		public NoConv(int x) {}
	}

	public static class Unwritable {
		public String getValue() {
			throw new IllegalStateException("getter 실패");
		}
	}

	@PostMapping(value = "/valid", consumes = "application/json")
	public String valid(@Valid @RequestBody Dto d) { return "ok"; }

	@GetMapping("/method-valid")
	public String methodValid(@RequestParam @Min(1) int n) { return "ok"; }

	@GetMapping("/param")
	public String param(@RequestParam String q) { return q; }

	@PostMapping("/part")
	public String part(@RequestPart("file") MultipartFile f) { return f.getName(); }

	@PostMapping("/upload")
	public String upload(@RequestParam("file") MultipartFile f) { return String.valueOf(f.getSize()); }

	@GetMapping("/header")
	public String header(@RequestHeader("X-Id") String id) { return id; }

	@GetMapping("/typed")
	public String typed(@RequestParam int n) { return "" + n; }

	@GetMapping(value = "/json", produces = "application/json")
	public Map<String, String> json() { return Map.of("a", "b"); }

	@GetMapping("/unwritable")
	public Unwritable unwritable() { return new Unwritable(); }

	@GetMapping("/noconv")
	public String noconv(@RequestParam NoConv x) { return "x"; }

	@GetMapping("/pathvar")
	public String pathvar(@PathVariable String id) { return id; }

	@GetMapping("/boom")
	public String boom() { throw new IllegalStateException("boom"); }

	@GetMapping("/dup")
	public String dup() { throw new DataIntegrityViolationException("duplicate key"); }

	@GetMapping("/optimistic")
	public String optimistic() { throw new OptimisticLockingFailureException("version"); }

	@GetMapping("/async")
	public DeferredResult<String> async() { return new DeferredResult<>(); }

	@GetMapping("/secure/x")
	public String secure() { return "secret"; }

	@PostMapping("/secure/x")
	public String securePost() { return "posted"; }

	@GetMapping("/admin")
	public String admin() { return "admin"; }

	/** 실제로 던져진 예외를 기록하고, 처리는 원래 리졸버에 맡긴다 (Ordered 구현: 람다 빈의 @Order 는 DispatcherServlet 정렬에 안 쓰임) */
	static class Recorder implements HandlerExceptionResolver, Ordered {
		public ModelAndView resolveException(HttpServletRequest req, HttpServletResponse res, Object h, Exception ex) {
			seen(req, ex);
			return null;
		}

		public int getOrder() {
			return Ordered.HIGHEST_PRECEDENCE;
		}
	}

	@Bean
	Recorder recorder() {
		return new Recorder();
	}

	@Bean
	SecurityFilterChain security(HttpSecurity http) throws Exception {
		http.authorizeHttpRequests(a -> a.requestMatchers("/secure/**").authenticated().requestMatchers("/admin").hasRole("ADMIN").anyRequest().permitAll())
			.httpBasic(Customizer.withDefaults())
			.csrf(c -> c.ignoringRequestMatchers(r -> !r.getRequestURI().startsWith("/secure")))
			.exceptionHandling(e -> e
				.authenticationEntryPoint((req, res, ex) -> {
					seen(req, ex);
					BasicAuthenticationEntryPoint b = new BasicAuthenticationEntryPoint();
					b.setRealmName("t");
					b.commence(req, res, ex);
				})
				.accessDeniedHandler((req, res, ex) -> {
					seen(req, ex);
					new AccessDeniedHandlerImpl().handle(req, res, ex);
				}));
		return http.build();
	}

	@Bean
	CommandLineRunner runner(Environment env) {
		return args -> {
			String name = System.getenv("NAME");
			int port = Integer.parseInt(env.getProperty("local.server.port"));
			HttpClient c = HttpClient.newHttpClient();
			String basic = "Basic " + Base64.getEncoder().encodeToString("user:pw".getBytes());
			List<String> out = new ArrayList<>();
			// 이름, 메서드, 경로, Content-Type, 본문, 추가 헤더
			String[][] cases = "nohandler".equals(System.getenv("MODE"))
				? new String[][] { { "no-mapping", "GET", "/nope", "", "", "" } }
				: new String[][] {
					{ "valid-body", "POST", "/valid", "application/json", "{}", "" },
					{ "method-valid", "GET", "/method-valid?n=0", "", "", "" },
					{ "json-broken", "POST", "/valid", "application/json", "{bad", "" },
					{ "json-empty", "POST", "/valid", "application/json", "", "" },
					{ "missing-param", "GET", "/param", "", "", "" },
					{ "missing-part", "POST", "/part", "multipart/form-data; boundary=B", "--B\r\nContent-Disposition: form-data; name=\"other\"\r\n\r\nx\r\n--B--\r\n", "" },
					{ "missing-header", "GET", "/header", "", "", "" },
					{ "type-mismatch", "GET", "/typed?n=abc", "", "", "" },
					{ "no-mapping", "GET", "/nope", "", "", "" },
					{ "wrong-method", "DELETE", "/param?q=1", "", "", "" },
					{ "not-acceptable", "GET", "/json", "", "", "Accept: application/xml" },
					{ "too-large", "POST", "/upload", "multipart/form-data; boundary=B", "--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.bin\"\r\nContent-Type: application/octet-stream\r\n\r\n" + "x".repeat(1500) + "\r\n--B--\r\n", "" },
					{ "unsupported-type", "POST", "/valid", "text/plain", "hi", "" },
					{ "unwritable", "GET", "/unwritable", "", "", "" },
					{ "no-converter", "GET", "/noconv?x=1", "", "", "" },
					{ "missing-path-var", "GET", "/pathvar", "", "", "" },
					{ "unhandled", "GET", "/boom", "", "", "" },
					{ "duplicate-key", "GET", "/dup", "", "", "" },
					{ "optimistic-lock", "GET", "/optimistic", "", "", "" },
					{ "async-timeout", "GET", "/async", "", "", "" },
					{ "unauthenticated", "GET", "/secure/x", "", "", "" },
					{ "anonymous-to-admin", "GET", "/admin", "", "", "" },
					{ "user-to-admin", "GET", "/admin", "", "", "Authorization: " + basic },
					{ "csrf-missing", "POST", "/secure/x", "", "", "Authorization: " + basic }
				};
			for (String[] k : cases) {
				HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + k[2]));
				b.method(k[1], k[4].isEmpty() ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(k[4]));
				b.header("X-Case", k[0]);
				if (!k[3].isEmpty()) b.header("Content-Type", k[3]);
				if (!k[5].isEmpty()) b.header(k[5].substring(0, k[5].indexOf(':')), k[5].substring(k[5].indexOf(':') + 2));
				HttpResponse<String> r = c.send(b.build(), HttpResponse.BodyHandlers.ofString());
				out.add(k[0] + "\t" + r.statusCode() + "\t" + SEEN.getOrDefault(k[0], "-"));
			}
			String mode = System.getenv("MODE");
			Files.write(Path.of("/out/" + name + ("nohandler".equals(mode) ? ".nohandler.tsv" : ".cases.tsv")), out);
			if ("nohandler".equals(mode)) return;
			List<String> st = new ArrayList<>();
			for (HttpStatus s : HttpStatus.values()) {
				Field f = HttpStatus.class.getField(s.name());
				st.add(s.value() + "\t" + s.name() + "\t" + s.getReasonPhrase() + "\t" + (f.isAnnotationPresent(Deprecated.class) ? "deprecated" : ""));
			}
			Files.write(Path.of("/out/" + name + ".status.tsv"), st);
			List<String> hs = new ArrayList<>();
			for (Field f : HttpHeaders.class.getFields())
				if (Modifier.isStatic(f.getModifiers()) && f.getType() == String.class) hs.add(f.getName() + "\t" + f.get(null) + "\t" + (f.isAnnotationPresent(Deprecated.class) ? "deprecated" : ""));
			Collections.sort(hs);
			Files.write(Path.of("/out/" + name + ".headers.tsv"), hs);
			Files.writeString(Path.of("/out/" + name + ".version.txt"), "Spring Framework " + SpringVersion.getVersion() + "\n");
		};
	}
}
