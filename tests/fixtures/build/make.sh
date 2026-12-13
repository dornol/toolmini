#!/usr/bin/env bash
# 빌드 실패 고정 자료: ../spring/app (Gradle) 과 아래의 작은 Maven 프로젝트를 상황별로 일부러 깨뜨려 Docker 에서 빌드한다.
# 출력 첫 줄에 실행한 명령을 "$ ..." 로 남긴다. 경로는 컨테이너 안(/w/demo)이라 이 컴퓨터 정보가 들어가지 않는다.
# 필요: Docker, maven:3.9-eclipse-temurin-21, eclipse-temurin:8-jre, Gradle 9 배포본(GRADLE_HOME=…/gradle-9.x)
set -uo pipefail
cd "$(dirname "$0")"
OUT=$(pwd)
: "${GRADLE_HOME:?GRADLE_HOME 을 Gradle 9 배포본 폴더로}"
IMG=maven:3.9-eclipse-temurin-21
W=$(mktemp -d)

broken() { mkdir -p "$1/src/main/java/test/app"; cat > "$1/src/main/java/test/app/Broken.java" <<'J'
package test.app;

import java.util.List;

public class Broken {
    public int total(List<String> items) {
        return items.size() + itemCount;
    }

    public String name() {
        return 42;
    }
}
J
}
failingTests() { mkdir -p "$1/src/test/java/test/app"; cat > "$1/src/test/java/test/app/PriceTest.java" <<'J'
package test.app;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.Map;
import org.junit.jupiter.api.Test;

class PriceTest {
    @Test
    void discountIsApplied() {
        assertEquals(9000, 10000 * 90 / 100 + 1, "10% 할인 가격");
    }

    @Test
    void lookupMissingProduct() {
        Map<String, Integer> prices = Map.of("A-1", 1000);
        int p = prices.get("B-2");
        assertEquals(0, p);
    }

    @Test
    void ok() {
        assertEquals(2, 1 + 1);
    }
}
J
}

# ── Gradle ──
gradle() { # 이름 명령설명 [이미지] -- 프로젝트수정함수 -- gradle 인자...
  local name=$1 img=$2; shift 2
  local d="$W/g-$name"; mkdir -p "$d"
  (cd ../spring/app && tar cf - --exclude=build --exclude=.gradle .) | (cd "$d" && tar xf -)
  local fix=$1; shift
  [ "$fix" != - ] && $fix "$d"
  { echo "\$ ./gradlew $*"
    docker run --rm -v toolmini-gradle:/root/.gradle -v "$GRADLE_HOME":/opt/gradle:ro -v "$d":/w/demo -w /w/demo "$img" \
      /opt/gradle/bin/gradle --no-daemon --console=plain "$@" 2>&1
  } | sed -e '/^Download https/d' > "$OUT/gradle-$name.txt"
  echo "  gradle-$name.txt"
}
fx_compile() { broken "$1"; }
fx_resolve() { cat >> "$1/build.gradle.kts" <<'K'
dependencies {
    implementation("com.example.internal:billing-client:2.3.0")
    implementation("com.google.guava:guava:99.0-jre")
}
K
}
fx_repo() { cat >> "$1/build.gradle.kts" <<'K'
repositories { maven { url = uri("https://nexus.example.invalid/repository/maven-public/") } }
dependencies { implementation("com.example.internal:billing-client:2.3.0") }
K
}
fx_test() { failingTests "$1"; cat >> "$1/build.gradle.kts" <<'K'
dependencies {
    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}
tasks.test { useJUnitPlatform() }
K
}
fx_release() { sed -i.bak 's/options.release = 17/options.release = 25/' "$1/build.gradle.kts"; rm "$1/build.gradle.kts.bak"; }
fx_toolchain() { sed -i.bak 's/tasks.withType<JavaCompile> { options.release = 17 }/java { toolchain { languageVersion = JavaLanguageVersion.of(25) } }/' "$1/build.gradle.kts"; rm "$1/build.gradle.kts.bak"; }
fx_typo() { sed -i.bak 's/implementation("org.springframework.boot:spring-boot-starter-validation")/implementaton("org.springframework.boot:spring-boot-starter-validation")/' "$1/build.gradle.kts"; rm "$1/build.gradle.kts.bak"; }

gradle ok "$IMG" - compileJava
gradle compile "$IMG" fx_compile build
gradle resolve "$IMG" fx_resolve build
gradle repo "$IMG" fx_repo build
gradle test "$IMG" fx_test test
gradle release "$IMG" fx_release build
gradle toolchain "$IMG" fx_toolchain build
gradle plugin "$IMG" - build -PbootVersion=9.9.9
gradle typo "$IMG" fx_typo build
gradle oldjvm eclipse-temurin:8-jre - build

# ── Maven ──
mvnp() { # 디렉터리 [추가 의존성 xml] [속성 xml] [빌드 플러그인 xml]
  mkdir -p "$1/src/main/java/test/app"
  cat > "$1/pom.xml" <<X
<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.5.16</version>
    <relativePath/>
  </parent>
  <groupId>test</groupId>
  <artifactId>demo</artifactId>
  <version>0.0.1</version>
  <properties>
    <java.version>17</java.version>
    ${3:-}
  </properties>
  ${5:-}
  <dependencies>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-test</artifactId><scope>test</scope></dependency>
    ${2:-}
  </dependencies>
  <build><plugins>
    <plugin><groupId>org.springframework.boot</groupId><artifactId>spring-boot-maven-plugin</artifactId></plugin>
    ${4:-}
  </plugins></build>
</project>
X
  cat > "$1/src/main/java/test/app/DemoApplication.java" <<'J'
package test.app;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class DemoApplication {
    public static void main(String[] args) {
        SpringApplication.run(DemoApplication.class, args);
    }
}
J
}
maven() { # 이름 프로젝트준비함수 -- mvn 인자...
  local name=$1 prep=$2; shift 2
  local d="$W/m-$name"; mkdir -p "$d"
  $prep "$d"
  { echo "\$ mvn $*"
    docker run --rm -v toolmini-m2:/root/.m2 -v "$d":/w/demo -w /w/demo $IMG mvn -B -ntp "$@" 2>&1
  } > "$OUT/maven-$name.txt"
  echo "  maven-$name.txt"
}
mp_ok() { mvnp "$1"; }
mp_compile() { mvnp "$1"; broken "$1"; }
mp_resolve() { mvnp "$1" '<dependency><groupId>com.example.internal</groupId><artifactId>billing-client</artifactId><version>2.3.0</version></dependency>'; }
mp_repo() { mvnp "$1" '<dependency><groupId>com.example.internal</groupId><artifactId>billing-client</artifactId><version>2.3.0</version></dependency>' '' '' '<repositories><repository><id>nexus</id><url>https://nexus.example.invalid/repository/maven-public/</url></repository></repositories>'; }
mp_test() { mvnp "$1"; failingTests "$1"; }
mp_release() { mvnp "$1"; sed -i.bak 's#<java.version>17</java.version>#<java.version>25</java.version>#' "$1/pom.xml"; rm "$1/pom.xml.bak"; }
mp_plugin() { mvnp "$1" '' '' '<plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-checkstyle-plugin</artifactId><version>9.9.9</version><executions><execution><phase>validate</phase><goals><goal>check</goal></goals></execution></executions></plugin>'; }
mp_badpom() { mvnp "$1"; sed -i.bak 's#<artifactId>demo</artifactId>#<artifactId>demo</artifactid>#' "$1/pom.xml"; rm "$1/pom.xml.bak"; }

maven ok mp_ok package -DskipTests
maven compile mp_compile package
maven resolve mp_resolve package
maven repo mp_repo package
maven test mp_test test
maven release mp_release package
maven plugin mp_plugin package
maven badpom mp_badpom package
rm -rf "$W"
