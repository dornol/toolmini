#!/bin/sh
# lock 파일을 실제 도구로 만든다 (인터넷 필요) → 이 폴더(또는 첫 인자)에
#   poetry.lock (Poetry 2) · uv.lock (uv) · Pipfile.lock (Pipenv) · composer.lock (Composer 2) · Gemfile.lock (Bundler, 리눅스·맥 플랫폼) · packages.lock.json (.NET 8, 두 대상 프레임워크)
# 프로젝트는 일부러 오래된 버전을 고정한 가상의 것. 판정은 check.mjs 의 checkLocksDir
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
U="$(id -u):$(id -g)"

mkdir -p "$T/py" "$T/php" "$T/rb" "$T/net"
cat > "$T/py/pyproject.toml" <<'X'
[project]
name = "sample-app"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = ["requests==2.25.0", "jinja2==2.11.2", "pyyaml==5.3.1"]

[tool.poetry]
package-mode = false
X
cat > "$T/py/Pipfile" <<'X'
[[source]]
url = "https://pypi.org/simple"
verify_ssl = true
name = "pypi"

[packages]
requests = "==2.25.0"
jinja2 = "==2.11.2"

[dev-packages]
pyyaml = "==5.3.1"

[requires]
python_version = "3.12"
X
docker run --rm -v "$T/py":/w -w /w python:3.12-slim sh -c '
  set -e
  pip install -q --root-user-action=ignore --disable-pip-version-check poetry==2.2.1 pipenv==2025.0.4 uv==0.9.5 >/dev/null
  poetry lock -q && cp poetry.lock /tmp/ && rm poetry.lock
  uv lock -q
  PIPENV_VENV_IN_PROJECT=0 pipenv lock >/dev/null 2>&1
  cp /tmp/poetry.lock . ; chown '"$U"' *.lock'
cp "$T/py/poetry.lock" "$T/py/uv.lock" "$T/py/Pipfile.lock" "$OUT/"

cat > "$T/php/composer.json" <<'X'
{
  "name": "example/sample-app",
  "require": { "symfony/http-foundation": "5.4.0", "guzzlehttp/guzzle": "7.4.0" },
  "require-dev": { "phpunit/php-timer": "5.0.3" },
  "config": { "platform": { "php": "8.1" }, "policy": { "advisories": { "block": false } }, "audit": { "block-insecure": false } }
}
X
docker run --rm -v "$T/php":/app -w /app composer:2 sh -c 'set -e; composer update -q --no-install --no-scripts --no-plugins && chown '"$U"' composer.lock'
cp "$T/php/composer.lock" "$OUT/"

cat > "$T/rb/Gemfile" <<'X'
source "https://rubygems.org"
gem "rack", "2.2.3"
gem "nokogiri", "1.13.9"
gem "rails-html-sanitizer", "1.4.3"
X
docker run --rm -v "$T/rb":/w -w /w ruby:3.3-slim sh -c 'set -e; bundle lock --add-platform x86_64-linux arm64-darwin >/dev/null && chown '"$U"' Gemfile.lock'
cp "$T/rb/Gemfile.lock" "$OUT/"

cat > "$T/net/sample.csproj" <<'X'
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFrameworks>net8.0;netstandard2.0</TargetFrameworks>
    <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="12.0.1" />
    <PackageReference Include="System.Text.Encodings.Web" Version="4.5.0" />
  </ItemGroup>
</Project>
X
docker run --rm -v "$T/net":/w -w /w mcr.microsoft.com/dotnet/sdk:8.0 sh -c 'set -e; dotnet restore -v q >/dev/null && chown '"$U"' packages.lock.json'
cp "$T/net/packages.lock.json" "$OUT/"
ls -l "$OUT"
