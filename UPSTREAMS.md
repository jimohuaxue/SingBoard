# Upstream sources / 上游清单

SingBoard is an independent integration. This repository contains the modified sources in one tree, not copies of upstream Git histories. Paths below are relative to this repository.

| Component | Upstream revision | What ships here |
| --- | --- | --- |
| `panel/` | [cedar2025/Xboard · d826a3b](https://github.com/cedar2025/Xboard/tree/d826a3b32f73bde24acce2a3ab033c6538ce121d) | Laravel sources, UI extensions, tests, database schema and lockfile. MIT notice preserved. |
| Admin distribution | [cedar2025/xboard-admin-dist · ef5f43d](https://github.com/cedar2025/xboard-admin-dist/tree/ef5f43da335092cbff8fdf0ad7ff9b4d92d7d0d7) | Reference only. Served from the pinned upstream runtime image. |
| `node/` | [cedar2025/Xboard-Node · 0a29338](https://github.com/cedar2025/Xboard-Node/tree/0a29338e1f102a462363ce3527417029f89bab28) | Go node and CLI with AnyReality, bootstrapping, validation and regression tests. Upstream [declares MPL-2.0](https://github.com/cedar2025/Xboard-Node/blob/0a29338e1f102a462363ce3527417029f89bab28/README.md#license). |
| `installer/` | [jimohuaxue/sing-box-233boy · 6082f1b](https://github.com/jimohuaxue/sing-box-233boy/tree/6082f1bf70ed4550a5fbd5c9fe147ba5228189d5) | Derived from [233boy/sing-box](https://github.com/233boy/sing-box). Managed installation, standalone script handling, local packaging, CLI and isolated tests. GPL-3.0 notice preserved. |

## Runtime

The [panel build](deploy/Panel.Dockerfile) is based on `ghcr.io/cedar2025/xboard@sha256:493c71b7c991c40eb3e114ccc6cbeda89d42b31e5a6341dd3eb9d7929dd7c13f`. The amd64 manifest is `sha256:3a32f4af1bf84a92fa2a44972643caa90d4d2a7926ff36b93285ea49f646c166`. The image revision, Composer lockfile and admin manifest were checked against the listed baseline. The compiled frontends, bundled payment plugins and Composer vendor directory are supplied by the upstream image, not republished as build artifacts in Git. Local changes are copied from the paths listed in the Dockerfile. Review that file when changing dependencies, configuration or database migrations.

The node follows [go.mod](node/go.mod) and [go.sum](node/go.sum), including upstream replacements for [sing-box](https://github.com/cedar2025/sing-box/tree/2e665cb7e295) and [Xray-core](https://github.com/cedar2025/Xray-core/tree/f47935539965). The standalone script is distinct from the managed node. No official association is claimed. See [license boundaries](LICENSE.md) before distributing builds.
