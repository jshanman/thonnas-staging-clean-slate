#!/bin/sh
# Fake thonnas binary for install tests: prints version when given --version
case "$1" in
  --version|-v) echo "thonnas 0.1.1-test (install-test mock)" ; exit 0 ;;
  *) echo "thonnas 0.1.1-test (install-test mock)" ; exit 0 ;;
esac

