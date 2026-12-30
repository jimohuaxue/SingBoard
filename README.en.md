# SingBoard

[简体中文](README.md) · [Quick start](#quick-start) · [Component licenses](LICENSE.md)

SingBoard is an independent community project based on [Xboard](https://github.com/cedar2025/Xboard). It keeps the account, plan, order and usage workflows, and adds an editor for AnyTLS with either regular TLS or REALITY. Users can copy a native sing-box subscription from their dashboard without entering the public key and Short ID by hand.

**Preview, not a production release.** The integration tests use disposable accounts, zero-cost orders and isolated network peers. Real payments and public server deployments are not covered.

## Quick start

On Linux with Git, Docker Compose v2+, Bash and Python 3:

```bash
git clone --depth 1 https://github.com/jimohuaxue/SingBoard.git
cd SingBoard
./singboard init
./singboard up
./singboard status
```

Visit **http://127.0.0.1:7001/**. Read the initial admin URL and generated credentials locally in `.state/access.txt`, change the credentials, and protect or remove that file. Do not run `init` again for an existing instance. The first build uses a digest-pinned Xboard image for PHP, dependencies and both compiled frontends. No nested Git checkout is required.

## Node management

Create a group, a matching plan and a machine in Xboard. Open **SingBoard** in the admin toolbar, add an AnyTLS node, choose its security mode and assign it to that machine and group. Enable both deployment and subscription visibility. Exporters that cannot represent AnyReality skip it rather than silently producing a plain TLS profile.

![AnyReality configuration with synthetic offline data](docs/images/anyreality.png)

The managed node embeds the fork selected in [go.mod](node/go.mod). Build on a compatible Linux host with Go 1.26+:

```bash
./singboard node-build
bash installer/package.sh singboard-node.tar.gz
```

For remote use, configure HTTPS and WebSocket forwarding for `/ws` first. Verify the bundle on your own server, extract it, and run the machine command from the directory containing `bin/` and `installer/`. Supply the token through the hidden prompt, never the command line. Use `singboard panel status` on the node to check the service. The independent 233boy installation is a separate mode, not a second writer for the same node.

## Operations

- `./singboard backup` creates a verified SQLite and environment snapshot. Plugins, theme data, certificates and Redis are separate.
- `./singboard stop` stops the panel. `./singboard up` starts it. `./singboard rebuild` rebuilds from local source and recreates the panel.
- `./singboard test` runs panel checks after a build. See the [test guide](docs/testing.md) for the isolated end-to-end checks.

See [security notes](SECURITY.md) before sharing reports. [Upstream revisions](UPSTREAMS.md) and [component licenses](LICENSE.md) are preserved. This is not an official Xboard or SagerNet distribution.
