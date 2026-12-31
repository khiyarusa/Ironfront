# Unsigned release honesty

Ironfront v1.0.0 artifacts are **not code-signed** and have **no OS notarization**.
There is no signing certificate in this build environment.

- Verify downloads with `sha256sum -c release/SHA256SUMS`.
- The server binary is built from the tagged commit with `cargo build --release --manifest-path server/Cargo.toml --bin ironfront-server`.
- The client bundle is a static app (dist + world data + fonts/icons + service worker) and runs behind the Rust server.
- Do not trust binaries from third parties without matching checksums and rebuilding from source.
