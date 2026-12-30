# SingBoard

<div align="center">

**在 Xboard 中管理 sing-box 节点，原生下发 AnyReality 订阅。**

![Status](https://img.shields.io/badge/status-preview-orange)
![Laravel](https://img.shields.io/badge/Laravel-12-ef4444)
![Go](https://img.shields.io/badge/Go-1.26%2B-00ADD8)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED)
[![License](https://img.shields.io/badge/license-by_component-555555)](LICENSE.md)

[快速开始](#quick-start) · [界面预览](#preview) · [节点接入](#nodes) · [使用文档](docs/guide.md) · [English](README.en.md)

</div>

## 📖 项目介绍

SingBoard 是基于 [Xboard](https://github.com/cedar2025/Xboard) 的独立社区项目。管理员可以在原后台为 AnyTLS 选择普通 TLS 或 REALITY；用户开通套餐后，在仪表盘复制 sing-box 订阅即可，不必再手填公钥和 Short ID。

保留原有用户、权限组、套餐、订单、支付插件、工单和流量统计。新增管理界面有独立源码，不修改上游压缩后的前端文件。

> [!IMPORTANT]
> **当前为预览版。** 已通过隔离环境的本地联调，暂未验证真实收款、跨机部署或生产负载。请用新实例试用，不要直接替换已有面板。

## ✨ 主要功能

- **AnyReality**：可视化生成密钥、验证配对、配置握手目标和 Padding，切换安全模式时要求确认。
- **机器托管**：使用配套节点端同步用户和配置，支持 WebSocket 推送与 REST 拉取；机器令牌不写进安装命令。
- **独立计量**：按账户上报流量，验证到期和额度耗尽后的新连接限制，以及恢复授权。
- **客户端适配**：原生 JSON 订阅携带 REALITY 公共参数，私钥不进入订阅。不支持该组合的导出器会跳过节点，不会错误地降级为普通 AnyTLS。
- **两种安装方式**：可使用托管节点，也可保留 233boy 独立管理。旧配置只做本地脱敏预览，不会自动迁移账号。

<a id="quick-start"></a>
## 🚀 快速开始

准备 Linux、Git、Docker Compose v2 或更新版本、Bash 和 Python 3。首次构建需要能访问 GHCR。面板运行时和上游前端由固定摘要的 Xboard 镜像提供，不需要在宿主机安装 PHP。

```bash
git clone --depth 1 https://github.com/jimohuaxue/SingBoard.git
cd SingBoard
./singboard init
./singboard up
./singboard status
```

打开 **http://127.0.0.1:7001/**。首次安装的管理员地址、邮箱和随机密码保存在本机 `.state/access.txt`。请在本机私下查看，登录后修改密码。不要将文件内容贴进 Issue。

`init` 只运行一次。已有实例直接运行 `./singboard up`。默认只绑定回环地址，不向公网开放；若端口已占用，请在首次初始化前设置 `SINGBOARD_PORT`，并在后续操作中保持一致。

<a id="preview"></a>
## 📷 界面预览

在管理后台顶部打开 **SingBoard 节点管理 → 添加节点 → REALITY · AnyReality**。

[![SingBoard 的 AnyReality 节点编辑器，使用离线示例数据](docs/images/anyreality.png)](docs/images/anyreality.png)

*截图由隔离的浏览器测试生成，使用示例域名和模拟字段，不对应真实服务器。*

<a id="nodes"></a>
## 🖥️ 节点接入

托管端基于 [Xboard-Node](https://github.com/cedar2025/Xboard-Node)，使用其内嵌的 sing-box 分支。**原版节点程序不能直接接收本项目新增的 AnyReality 配置。**

1. 先让目标机器能通过可信 HTTPS 访问面板，在站点设置中填写地址，反向代理需支持 `/ws`。
2. 在原后台创建权限组、套餐和机器，再将节点分配给机器及权限组。
3. 在与目标架构匹配的 Linux 环境中，用 Go 1.26+ 构建并打包：

   ```bash
   ./singboard node-build
   bash installer/package.sh singboard-node.tar.gz
   ```

4. 将整包安全送到目标机，核对校验值，解压后在 `bin/` 与 `installer/` 所在的目录执行面板提供的绑定命令。按提示输入该机器的令牌。

详见 [安装器说明](installer/README.md)。托管模式使用 systemd；独立模式管理的是另一份配置。不要让两套服务占用同一监听端口。

## 📚 文档

| 内容 | 入口 |
| --- | --- |
| 本地配置、首次开通、备份和升级 | [使用指南](docs/guide.md) |
| 托管和独立模式、已有配置预览 | [安装器](installer/README.md) |
| 协议组合、测试方法、已知限制 | [验收说明](docs/testing.md) |
| PHP 接口与前端扩展 | [panel](panel/README.md) |
| Go 节点与上游差异 | [node](node/README.md) |
| 版本来源及许可证 | [上游清单](UPSTREAMS.md) · [许可证](LICENSE.md) |

## 🤝 反馈与贡献

欢迎提交可复现的问题和针对性 Pull Request。请先阅读[安全说明](SECURITY.md)，勿上传真实订阅、数据库、密钥、二维码或未脱敏日志。项目仅用于你有权管理的设备和网络。

感谢 [cedar2025/Xboard](https://github.com/cedar2025/Xboard)、[cedar2025/Xboard-Node](https://github.com/cedar2025/Xboard-Node)、[233boy/sing-box](https://github.com/233boy/sing-box) 及 [SagerNet/sing-box](https://github.com/SagerNet/sing-box) 的贡献者。SingBoard 不代表这些项目的官方版本。
