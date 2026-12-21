FROM eclipse-temurin:21-jdk-noble
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends systemd systemd-sysv logrotate >/dev/null && rm -rf /var/lib/apt/lists/* \
 && ln -sf /opt/java/openjdk/bin/java /usr/bin/java && useradd -r -m -s /usr/sbin/nologin app
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
