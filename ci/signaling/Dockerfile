FROM debian:trixie-slim
COPY --chmod=755 signaling-server /usr/local/bin/signaling-server
USER 65534:65534
EXPOSE 7000/tcp
ENTRYPOINT ["/usr/local/bin/signaling-server"]
CMD ["0.0.0.0:7000"]
