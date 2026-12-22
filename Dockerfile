FROM docker.io/oven/bun:1.5.0-slim AS build
WORKDIR /build
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile
COPY bunfig.toml tsconfig.json server.ts ./
COPY src/ ./src/
COPY contract/cli.json contract/CLI-LICENSE ./contract/
COPY migrations/ ./migrations/
RUN bun run build && mkdir -p /state/ziptwig

FROM gcr.io/distroless/base-nossl-debian13:nonroot AS runtime
WORKDIR /var/task
ENV HOST=0.0.0.0 PORT=8080 SQLITE_PATH=/var/lib/ziptwig/ziptwig.sqlite
COPY --from=build --chown=65532:65532 /state/ /var/lib/
COPY --from=build /build/dist/ziptwig /usr/local/bin/ziptwig
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD ["/usr/local/bin/ziptwig", "health"]
ENTRYPOINT ["/usr/local/bin/ziptwig"]

FROM runtime AS lambda
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.0.1 /lambda-adapter /opt/extensions/lambda-adapter
ENV AWS_LWA_READINESS_CHECK_PATH=/rest/health AWS_LWA_READINESS_CHECK_HEALTHY_STATUS=200-299

FROM runtime AS http
