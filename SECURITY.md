# Security / 安全说明

This project is a preview. Use it only on infrastructure you are authorized to manage.

- Do not post credentials, admin paths, machine tokens, subscription links, private keys, user identifiers, QR codes, database backups or raw logs in public issues. Replace addresses and hostnames with reserved examples.
- Keep `.state/` private. The initial access file, the environment and SQLite backups contain secrets. The public examples are not production configuration.
- For a suspected exposure, revoke or rotate the affected credentials first. Removing a file from the latest Git commit does not remove it from history.
- For security issues, use GitHub private vulnerability reporting if available. Otherwise ask the maintainer for a private contact channel without disclosing sensitive details publicly.

请只在获授权的设备上使用本项目。公开反馈前，删除订阅链接、账号、管理入口、主机地址和日志中的令牌；不要提交 `.state`、配置备份、证书或二维码。发现泄露应先撤销或轮换受影响的凭据。安全问题请优先通过私密渠道报告。
