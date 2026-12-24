# Linux install uses source tarball (npm install + npm link); need Node.js v22.22.2+ and npm.
FROM node:25-alpine
RUN apk add --no-cache curl ca-certificates bash
COPY test/install-beta/linux-test/run-test.sh /run-test.sh
RUN sed -i 's/\r$//' /run-test.sh && chmod +x /run-test.sh
CMD ["/run-test.sh"]

