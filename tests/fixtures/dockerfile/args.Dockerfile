ARG IMG=alpine
ARG TAG
ARG EMPTY=
FROM ${IMG}:${TAG:-3.21} AS one
FROM ${IMG} AS two
FROM --platform=linux/amd64 alpine:3.21 AS three
FROM --platform=$TARGETPLATFORM alpine:3.21 AS four
FROM ${IMG}${EMPTY}:3.21 AS five
FROM ${MISSING:-alpine} AS six
FROM ${IMG:-x}:${TAG:-3.21}${UNDECL:-} AS seven
