# SingBoard 安装器（233boy 分支）

## 托管模式：本机作为一台面板机器

在可信整包的根目录执行，要求 Linux、systemd、Bash、`/usr/bin/python3` 3.8+、系统 CA 和 root。`installer/` 与 `bin/` 必须同级。确认 `bin/xboard-node` 和 `bin/xbctl` 是本项目针对目标架构的可执行构建；缺失或版本探测失败即中止，不从网络补齐。不要单独下载 `install.sh`，也不要 `curl | bash`。

```bash
bash installer/install.sh --managed --panel https://panel.example.com --machine-id 1
```

`--managed` 必须在首位。面板使用 HTTPS 基址，不带凭据、查询参数或片段；机器 ID 为正整数。交互时在隐藏提示中输入机器令牌；自动化用秘密管理器接入标准输入，或在上面命令末尾加 `< /path/to/machine-token`（权限 0600、仅一行）。不支持 `--token`，不要把令牌放到命令、URL 或 shell 历史中。

只安装和启动 `singboard-node.service`，不创建默认 Hysteria2，不探测公网 IP，不安装系统包，不修改 `sing-box`、Caddy、旧 `sb`、别名或 `.bashrc`。实际监听端口来自面板，请先避免与独立节点冲突。启动请求成功不等于面板已经鉴权或全部节点已运行。

```bash
sb panel status          # 本地机器 ID、面板、两项构建版本、systemd 活动状态
sb panel nodes           # HTTPS POST 查询已分配节点；仅输出 id/type/name 的 JSON 数组
sb panel logs            # 最近 100 条日志；可追加 -f 持续查看
sb panel sync            # 重启受管服务，重新发现节点，会中断现有连接
sb panel unbind --yes    # 仅本机：停止、禁用、删除绑定配置与本机凭据
```

**已有 sb 时**：保留原入口，改用 `/usr/local/bin/singboard panel status`，其他子命令同理。没有 `sb` 时自动创建快捷链接；本分支独立模式自带 `sb panel` 分发。旧版 `sb` 自身的更新行为不受本安装器控制。

机器模式通过 `machine.machine_id` 和 `machine.token_env` 绑定，使用内嵌 `singbox`，无额外健康端口。配置 `/etc/singboard-node/config.yml` 为 YAML 兼容的 JSON；凭据单独存于 `/etc/singboard-node/credentials.env`，均为 0600。服务从 `EnvironmentFile` 读取，原始及 URL 转义的机器令牌在写入 journal 前过滤；服务器端访问日志仍须在面板/反代侧保护。程序位于 `/usr/local/lib/singboard-node/`，运行数据与证书位于 `/var/lib/singboard-node/`。不要直接执行私有 `xbctl upgrade`、`bind` 或 `service`，这些上游接口指向另一套固定路径；管理入口仅调用它的 `version`。

已绑定时不会覆盖凭据。解绑保留服务文件、本地程序和运行数据，不会删除面板机器或撤销远端令牌；请在面板轮换令牌。需要重新绑定时，再运行整包命令。服务文件或 `singboard` 入口与整包不符时会拒绝覆盖，请先人工核对。

### 旧节点只读预览

```bash
bash installer/sing-box.sh panel export    # 安装前也可用；安装后可用 sb panel export
```

仅扫描 `/etc/sing-box/conf/*.json` 的标准 JSON 入站，输出 `nodes`、`skipped`。仅保留允许的协议类型、监听端口、TLS 和 REALITY 布尔值；不含文件名、域名、地址、用户、密码、UUID、密钥或链接。跳过符号链接、损坏文件和不支持的入站。不上传、不迁移、不改变配置或服务。

### 本地打包与隔离验证

```bash
# 从整包根目录运行，使用 GNU tar；只打包白名单中的脚本、说明、许可和两个已有构建
bash installer/package.sh singboard-node.tar.gz
# 测试在普通用户下执行，需要 bubblewrap、用户命名空间、Python 3.12+、OpenSSL、jq 和 GNU 工具
bash installer/tests/run.sh
SINGBOARD_TEST_BIN="$PWD/bin" bash installer/tests/run.sh
for f in installer/*.sh installer/src/*.sh installer/tests/*.sh; do bash -n "$f" || exit 1; done
```

整包命令输出 SHA-256，解压后保持 `installer/` 与 `bin/` 同级。只使用可信来源提供的整包和校验值。默认测试使用替身二进制；设置 `SINGBOARD_TEST_BIN` 后复制本地构建，直接执行服务启动命令，通过回环 HTTPS 模拟面板验证发现与握手。系统管理命令始终是替身；无法创建隔离环境时不回退到主机。存在 `/usr/bin/sing-box` 时还会测试真实独立内核。

## 独立模式（原 233boy 命令）

```bash
bash installer/install.sh --standalone -f /root/sing-box-linux-amd64.tar.gz
# 或直接 bash installer/install.sh，默认独立模式
```

保留独立模式原有的依赖安装、IP 检测、默认 Hysteria2、协议管理及独立内核/Caddy 更新。未指定 `-f` 时仍会下载独立的 sing-box 内核（与受管二进制无关）。脚本固定来自当前 `installer/`，`-l` 作为兼容选项。禁用会覆盖本分支的在线脚本更新与自动卸载重装；重装前请自行备份。

本目录于 2026-12-30 在 [233boy 分支](https://github.com/jimohuaxue/sing-box-233boy/tree/6082f1bf70ed4550a5fbd5c9fe147ba5228189d5) 基础上修改，保留 [GPL-3.0](LICENSE)。托管与独立模式互不替代，AnyReality 界面针对托管模式。

### 独立模式命令参考

使用：`sing-box help`

```
sing-box script v1.0 by 233boy
Usage: sing-box [options]... [args]...

基本:
   v, version                                      显示当前版本
   ip                                              返回当前主机的 IP
   pbk                                             同等于 sing-box generate reality-keypair
   get-port                                        返回一个可用的端口
   ss2022                                          返回一个可用于 Shadowsocks 2022 的密码

一般:
   a, add [protocol] [args... | auto]              添加配置
   c, change [name] [option] [args... | auto]      更改配置
   d, del [name]                                   删除配置**
   i, info [name]                                  查看配置
   qr [name]                                       二维码信息
   url [name]                                      URL 信息
   log                                             查看日志
更改:
   full [name] [...]                               更改多个参数
   id [name] [uuid | auto]                         更改 UUID
   host [name] [domain]                            更改域名
   port [name] [port | auto]                       更改端口
   path [name] [path | auto]                       更改路径
   passwd [name] [password | auto]                 更改密码
   key [name] [Private key | auto] [Public key]    更改密钥
   method [name] [method | auto]                   更改加密方式
   sni [name] [ ip | domain]                       更改 serverName
   new [name] [...]                                更改协议
   web [name] [domain]                             更改伪装网站

进阶:
   dns [...]                                       设置 DNS
   dd, ddel [name...]                              删除多个配置**
   fix [name]                                      修复一个配置
   fix-all                                         修复全部配置
   fix-caddyfile                                   修复 Caddyfile
   fix-config.json                                 修复 config.json
   import                                          导入 sing-box/v2ray 脚本配置

管理:
   un, uninstall                                   卸载
   u, update [core | caddy] [ver]                  独立内核或 Caddy 更新
   U, update.sh                                    已禁用上游脚本更新
   s, status                                       运行状态
   start, stop, restart [caddy]                    启动, 停止, 重启
   t, test                                         测试运行
   reinstall                                       已禁用自动重装，请用本地整包

测试:
   debug [name]                                    显示一些 debug 信息, 仅供参考
   gen [...]                                       同等于 add, 但只显示 JSON 内容, 不创建文件, 测试使用
   no-auto-tls [...]                               同等于 add, 但禁止自动配置 TLS, 可用于 *TLS 相关协议
其他:
   bbr                                             启用 BBR, 如果支持
   bin [...]                                       运行 sing-box 命令, 例如: sing-box bin help
   [...] [...]                                     兼容绝大多数的 sing-box 命令, 例如: sing-box generate uuid
   h, help                                         显示此帮助界面

谨慎使用 del, ddel, 此选项会直接删除配置; 无需确认
反馈问题) https://github.com/jimohuaxue/SingBoard/issues
文档(doc) https://233boy.com/sing-box/sing-box-script/
```
