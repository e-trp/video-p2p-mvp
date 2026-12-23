FROM rust:1-trixie AS build
RUN apt-get update && apt-get install -y --no-install-recommends cmake pkg-config \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY apps/cli ./apps/cli
RUN cargo build --locked --release -p signaling-server

FROM scratch
COPY --from=build /src/target/release/signaling-server /signaling-server
