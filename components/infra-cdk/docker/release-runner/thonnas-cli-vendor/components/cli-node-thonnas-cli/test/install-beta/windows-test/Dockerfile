# Simulate Windows artifact path: Linux container with uname overrides so the script
# downloads thonnas-cli-latest-win32-x64.exe (mock is a shell script).
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates bash && rm -rf /var/lib/apt/lists/*
COPY test/install-beta/windows-test/run-test.sh /run-test.sh
RUN sed -i 's/\r$//' /run-test.sh && chmod +x /run-test.sh
CMD ["/run-test.sh"]

