# syntax=docker/dockerfile:1
ARG JDK=21
FROM eclipse-temurin:${JDK}-jdk AS build
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/root/.gradle ./gradlew bootJar
FROM eclipse-temurin:${JDK}-jre
ARG APP_HOME=/app
ENV APP_HOME=${APP_HOME} JAVA_OPTS=""
WORKDIR ${APP_HOME}
COPY --from=build /src/build/libs/*.jar app.jar
COPY <<EOT /etc/motd
hello
EOT
RUN <<EOT
echo $notdefined
EOT
USER 1000
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
