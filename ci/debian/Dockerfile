FROM node:22-trixie-slim AS node
FROM rust:1-trixie

RUN apt-get update && apt-get install -y --no-install-recommends \
    cmake pkg-config libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
    librsvg2-dev patchelf libssl-dev python3 xvfb xauth dbus-x11 \
    openbox wmctrl fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
RUN rustup component add rustfmt clippy
COPY --from=node /usr/local/bin/node /usr/local/bin/node

ENV CARGO_BUILD_JOBS=2 \
    CARGO_PROFILE_DEV_DEBUG=0 \
    CARGO_PROFILE_TEST_DEBUG=0 \
    RUST_TEST_THREADS=2
WORKDIR /workspace
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY apps ./apps
# Fail at image creation if the application's tracked lockfile is missing from the context.
COPY apps/desktop/src-tauri/Cargo.lock ./apps/desktop/src-tauri/Cargo.lock
COPY docs/SPECIFICATION.md ./docs/SPECIFICATION.md
COPY scripts ./scripts
CMD ["bash", "scripts/check-debian.sh"]
