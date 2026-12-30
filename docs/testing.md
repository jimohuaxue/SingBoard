# 验收范围与开发测试

当前版本标为 **Preview**。以下测试使用临时账户、示例主机名、临时密钥和自建回环服务。不需要生产数据库、真实支付或第三方节点。

## 基本检查

```bash
./singboard build
./singboard test
(cd node && CGO_ENABLED=0 go test -tags='with_quic with_utls with_wireguard with_acme with_clash_api' ./...)
(cd panel && node --test tests/SingBoard/admin.test.mjs)
```

Firefox 用例要求 Node.js 22+ 和本机 Firefox，使用隔离会话及 HTTP 测试数据。发布仓库不内置上游前端构建产物；未单独放置 `panel/public/assets/admin/manifest.json` 时，依赖该本地 dist 的一项用例会跳过。Compose 运行时直接使用镜像中已有的前端。

## 集成检查

需要 Linux、Docker Compose、用户命名空间、bubblewrap、socat、OpenSSL、curl、jq、Python 3.12+、Node.js 22+、Go 1.26+ 和带有相应功能的 sing-box。使用专用、私有、可写的 `TMPDIR`，确保路径足够短以便创建 Unix 套接字。测试脚本会新建并清理它自己的 Compose 项目和卷；请先确认 Docker context 指向测试机。

```bash
./singboard node-build
SINGBOARD_TEST_BIN="$PWD/bin" bash installer/tests/run.sh
# 仅测试面板和独立参考对端：
tests/run-isolated.sh --panel-only
# 完整测试（包括托管节点）：
tests/run-isolated.sh
```

如需实测浏览器操作，另设置 `SINGBOARD_CHROME` 指向本机 Chromium 可执行文件，确保 Node 能加载 `playwright-core`（可通过 `NODE_PATH` 指定）。Chromium 使用临时账户在真实 Laravel 面板上测试，不把登录信息写入仓库。

## 测试内容

- 两名用户注册、零元下单、结算、取得各自的订阅。旧客户端和不能表达 AnyReality 的导出器不应收到错误的 TLS 节点。
- AnyReality 与普通 TLS 的显式切换；密钥配对校验、错误日志脱敏、旧机器 WebSocket 与 REST 权限隔离。
- 原生 JSON 用 `sing-box check` 校验。真实通信检查提取相应出站，在网络命名空间内接临时 SOCKS 入站，通过唯一回显校验负载。测试路由只对测试回显地址生效，不更改宿主的 TUN、DNS 或路由。
- 托管组合：AnyReality、普通 AnyTLS、Hysteria2、TUIC v5、VLESS REALITY + Vision、Shadowsocks 2022 AES-128、Trojan TLS、VMess WS TLS、VLESS WS TLS、VMess TCP。这是 **10 种配置组合**，不是 10 个独立协议。部分隔离样例使用自签名证书，仅供测试。
- 分别比较两人的计量增量，检查错误凭据被拒绝，以及一人到期、额度耗尽与恢复时另一人的连接不受影响。每次重建测试客户端，测的是新连接。

## 不代表什么

本地测试不等同于真实跨机部署、公众 CA 续期、真实支付回调、所有客户端版本兼容、线上容量、已有长连接强制切断或断网补报恰好一次。安装器的 systemd 操作通过隔离替身验证，并非在测试宿主安装服务。旧节点支持只读预览，不会自动迁移现有用户。
