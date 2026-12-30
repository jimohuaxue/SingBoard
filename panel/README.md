# SingBoard · Panel

该目录基于 [Xboard](https://github.com/cedar2025/Xboard)，保留 MIT 声明。请从[仓库根目录](../README.md)启动，不是独立的 `composer install` 模板。用户和管理端的编译资源、PHP 依赖及内置插件由固定摘要的上游容器提供，仓库不重复分发。详见 [构建文件](../deploy/Panel.Dockerfile)。

- `app/Models/Server.php`：复用 `anytls` 类型，`protocol_settings.security` 取 `tls` 或 `reality`。
- `app/Http/Requests/Admin/ServerSave.php`：校验密钥配对、握手目标与 Short ID。
- `app/Services/ServerService.php` 与 `app/Services/NodeRegistry.php`：分别处理节点配置和发送时的机器归属检查。
- `app/Protocols/SingBox.php`：生成订阅并按内核版本选择默认模板，不覆盖自定义模板。
- `public/singboard/`：独立的浏览器模块和样式；`resources/views/admin.blade.php` 和 `theme/Xboard/dashboard.blade.php` 加载扩展，不改压缩产物。

后台已移除固定的验证码站点参数。如要启用验证码，请自行配置对应服务。`panel/.env.example` 只提供模板，不能当成已初始化环境使用。
