// 화면이 예시(SAMPLE)에서 만든 설정을 그대로 꺼낸다: Spring Security 설정 클래스·세션 쿠키 속성·nginx 조각
// jiti gen.mjs <앱 폴더> <nginx 폴더>
import fs from "node:fs";
import * as S from "../../../src/lib/sechead.ts";

export function generated() {
  const rec = S.recommend(S.analyze(S.SAMPLE));
  return { rec, spring: S.springSnippet(rec), cookie: S.SPRING_COOKIE, nginx: S.nginxSnippet(rec) };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [app, ngx] = process.argv.slice(2);
  const g = generated();
  // 화면의 코드는 패키지·프로필만 붙이고, 「원래 설정」 자리에 모두 허용을 넣는다
  const java = "package t;\n\nimport org.springframework.context.annotation.Profile;\n" + g.spring.replace("@Configuration\n", '@Configuration\n@Profile("custom")\n').replace("// .authorizeHttpRequests(...) 등 원래 설정은 그대로", ".authorizeHttpRequests(a -> a.anyRequest().permitAll())");
  fs.writeFileSync(`${app}/src/main/java/t/SecurityHeadersConfig.java`, java);
  fs.writeFileSync(`${app}/src/main/resources/application-custom.properties`, g.cookie);
  fs.mkdirSync(ngx, { recursive: true });
  fs.writeFileSync(
    `${ngx}/default.conf`,
    `# 뒤 서버 흉내: 버전·X-Frame-Options 를 붙이고 쿠키에 아무 속성도 없음
server {
  listen 8081;
  location / {
    add_header X-Powered-By "Express";
    add_header X-Frame-Options "DENY";
    add_header Set-Cookie "sid=abc; Path=/";
    return 200 "upstream";
  }
}
server {
  listen 80;
${g.nginx.replace(/^/gm, "  ").trimEnd()}
  location / { return 200 "ok"; }
  # 오류 응답에도 붙는지 (always)
  location = /missing { return 404; }
  location /app { proxy_pass http://127.0.0.1:8081/; }
  # location 에 add_header 가 하나라도 있으면 server 의 add_header 는 하나도 상속되지 않는다
  location /own { add_header X-Own "1"; return 200 "own"; }
}
`,
  );
}
