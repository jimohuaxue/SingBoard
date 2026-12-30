# SingBoard · Managed Node

Based on [Xboard-Node](https://github.com/cedar2025/Xboard-Node), whose source is marked [MPL-2.0](LICENSE). The upstream Go module path is retained for internal imports. This fork adds AnyTLS with REALITY, validates its key material and padding before switching listeners, and handles the first user snapshot arriving before or after configuration.

Build from the **repository root** on Linux:

```bash
./singboard node-build
bash installer/package.sh singboard-node.tar.gz
```

Do not replace the resulting managed node with a stock Xboard-Node release. See the [machine installer](../installer/README.md), [sample machine configuration](config.yml.example), [tests](../docs/testing.md) and [dependency notices](../LICENSE.md). The upstream `Makefile` and `Dockerfile` remain for reference; the documented packaging flow uses the root wrapper, not `make install`.
