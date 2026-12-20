# syntax=docker/dockerfile:1
ARG BASE=alpine:3.21
from $BASE as Builder
RUN echo build \

    && echo done
workdir /app
MAINTAINER someone@example.test
Healthcheck CMD true
FROM alpine:3.21 AS builder
FROM alpine:3.21 As mixed
FROM --platform=$BUILDPLATFORM alpine:3.21 AS scratch
