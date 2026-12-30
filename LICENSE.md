# Component licenses

SingBoard groups separate components in one repository. It does **not** relicense the combined tree under a single license.

| Scope | Terms |
| --- | --- |
| Xboard-derived panel and SingBoard panel extensions | [MIT](panel/LICENSE), preserving the upstream copyright and permission notice |
| Xboard-Node source and changes to that component | [Mozilla Public License 2.0](node/LICENSE), as stated by the [upstream project](https://github.com/cedar2025/Xboard-Node/blob/0a29338e1f102a462363ce3527417029f89bab28/README.md#license) |
| 233boy-based installer and modifications | [GNU General Public License v3.0](installer/LICENSE) |

The original authors retain their rights. See [UPSTREAMS.md](UPSTREAMS.md) for source references, exact revisions and the changes in this integration. Component notices and applicable third-party terms continue to apply. No additional rights to upstream logos, compiled distributions, container images or third-party dependencies are granted here.

The Go dependency graph includes software with separate terms, notably the [embedded core's license and naming notice](https://github.com/cedar2025/sing-box/blob/2e665cb7e295/LICENSE). A source license for the node alone is **not** a license for every linked binary. Review the applicable notices, corresponding-source and redistribution obligations before distributing a bundled executable or container.
