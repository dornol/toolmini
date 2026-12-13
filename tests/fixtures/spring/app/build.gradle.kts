// 시작 로그·의존성 트리·JAR·access log·OpenAPI 시험 자료를 만드는 작은 앱 (../make.sh 가 씀)
// -PbootVersion=3.5.16|4.0.10, -Pnoh2 (내장 DB 없음), -Pconflicts (일부러 버전 충돌을 만드는 의존성), -Ptracing (Micrometer Tracing), -Pprometheus (Prometheus 레지스트리), -Pmigrator (spring-boot-properties-migrator)
plugins {
    java
    id("org.springframework.boot")
    id("io.spring.dependency-management") version "1.1.7"
}
group = "test"
version = "0.0.1"
tasks.withType<JavaCompile> { options.release = 17 }
repositories { mavenCentral() }
val boot4 = (findProperty("bootVersion") as String? ?: "3.5.16").startsWith("4")
dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("org.springframework.boot:spring-boot-starter-data-jpa")
    implementation("org.springframework.boot:spring-boot-starter-validation")
    implementation("org.springframework.boot:spring-boot-starter-actuator")
    implementation("org.springdoc:springdoc-openapi-starter-webmvc-ui:" + (if (boot4) "3.0.0" else "2.8.13"))
    if (!project.hasProperty("noh2")) runtimeOnly("com.h2database:h2")
    runtimeOnly("org.postgresql:postgresql")
    // 운영 로그에 traceId·spanId 가 찍히게 (../../applog/make.sh)
    if (project.hasProperty("tracing")) implementation("io.micrometer:micrometer-tracing-bridge-brave")
    // /actuator/prometheus (../../metrics/make.sh)
    if (project.hasProperty("prometheus")) runtimeOnly("io.micrometer:micrometer-registry-prometheus")
    // 옛 설정 키를 알려 주는 Boot 도구, Boot 업그레이드 검사 정답표 (../../boot/make.sh)
    if (project.hasProperty("migrator")) runtimeOnly("org.springframework.boot:spring-boot-properties-migrator")
    if (project.hasProperty("conflicts")) {
        // 직접 고른 옛 버전이 BOM·다른 라이브러리가 원하는 버전과 부딪히게
        implementation("com.google.guava:guava:31.1-jre")
        implementation("com.google.cloud:google-cloud-storage:2.40.0")
        implementation("commons-logging:commons-logging:1.2")
        implementation("org.apache.httpcomponents:httpclient:4.5.13")
        implementation("javax.servlet:javax.servlet-api:4.0.1")
        implementation("org.slf4j:slf4j-simple:2.0.13")
        implementation("com.fasterxml.jackson.core:jackson-databind:2.15.0")
    }
}
