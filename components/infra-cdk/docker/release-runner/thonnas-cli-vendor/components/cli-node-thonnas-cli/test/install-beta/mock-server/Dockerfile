# Serve install script, fake binaries (Linux/Windows/darwin), and source tarball from website (same path as macOS).
# Build from component root: docker build -f test/install-beta/mock-server/Dockerfile .
FROM python:3.12-alpine
WORKDIR /srv
RUN apk add --no-cache bash curl
COPY scripts/install-beta.sh /srv/install-beta
COPY test/install-beta/mock-server/content/fake-thonnas.sh /srv/fake-thonnas.sh
RUN sed -i 's/\r$//' /srv/install-beta /srv/fake-thonnas.sh 2>/dev/null || true && \
  chmod +x /srv/install-beta /srv/fake-thonnas.sh && \
  mkdir -p /srv/beta/latest && \
  curl -sSL -o /srv/beta/latest/thonnas-cli-latest-source.tar.gz "http://sea.thonnas.parfiamlabs.com/beta/latest/thonnas-cli-latest-source.tar.gz" && \
  cp /srv/fake-thonnas.sh /srv/beta/latest/thonnas-cli-latest-linux-x64 && \
  cp /srv/fake-thonnas.sh /srv/beta/latest/thonnas-cli-latest-win32-x64.exe && \
  cp /srv/fake-thonnas.sh /srv/beta/latest/thonnas-cli-latest-darwin-x64 && \
  cp /srv/fake-thonnas.sh /srv/beta/latest/thonnas-cli-latest-darwin-arm64 && \
  chmod +x /srv/beta/latest/thonnas-cli-latest-linux-x64 /srv/beta/latest/thonnas-cli-latest-win32-x64.exe /srv/beta/latest/thonnas-cli-latest-darwin-x64 /srv/beta/latest/thonnas-cli-latest-darwin-arm64
EXPOSE 8000
CMD ["python3", "-m", "http.server", "8000", "--directory", "/srv"]

