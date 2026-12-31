FROM docker.io/oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS build
WORKDIR /build
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile
COPY bunfig.toml tsconfig.json server.ts ./
COPY src/ ./src/
COPY contract/cli.json contract/CLI-LICENSE ./contract/
COPY migrations/ ./migrations/
COPY LICENSE ./
COPY tools/notices.sh ./tools/
RUN bun run build && sh tools/notices.sh && mkdir -p /state/ziptwig

FROM gcr.io/distroless/base-nossl-debian13:nonroot@sha256:a6d287ece9070d33e24682f426e24c95f3ee30ca5a5ffc0826d6be87aba0441b AS runtime
WORKDIR /var/task
ENV HOST=0.0.0.0 PORT=8080 SQLITE_PATH=/var/lib/ziptwig/ziptwig.sqlite
COPY --from=build --chown=65532:65532 /state/ /var/lib/
COPY --from=build /build/dist/ziptwig /usr/local/bin/ziptwig
COPY --from=build /build/dist/licenses/ /usr/share/licenses/ziptwig/
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD ["/usr/local/bin/ziptwig", "health"]
ENTRYPOINT ["/usr/local/bin/ziptwig"]

FROM runtime AS lambda
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.0.1@sha256:1e5ab4d9242167500ed8a7bed8a79b448228aaa51cf382fb51fe4bf8a5f9a811 /lambda-adapter /opt/extensions/lambda-adapter
ENV AWS_LWA_READINESS_CHECK_PATH=/rest/health AWS_LWA_READINESS_CHECK_HEALTHY_STATUS=200-299

FROM runtime AS http
