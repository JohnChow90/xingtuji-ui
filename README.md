# xingtuji-ui

Versioned open-source UI components and original source code for the Xingtuji WeChat Mini Program.

星图记（Xingtuji）微信小程序的 UI 组件库按版本归档的开源仓库。每个版本目录内包含该版本全部 UI 组件的**原始源码**（`.js / .json / .wxml / .wxss` 原样提取，不做美化、改写或压缩；1.11.5 / 1.11.6 为 25 个组件，1.11.8 起为 24 个）、全局样式、以及组件依赖闭包中的宿主工具模块。

## 定位与边界

- 这是一个**源码快照仓库**：组件代码与发布版本一一对应，可追溯到源仓库的 Git ref。
- 不是 npm 包，不提供官方支持，不承诺跨小程序零配置复用。
- 组件为微信小程序原生自定义组件语法（非框架编译产物）。
- 业务依赖组件（依赖宿主 `utils` / CloudBase / 业务状态）会在文档中明确标记，见 [docs/COMPONENTS.md](docs/COMPONENTS.md)。

## 版本快照

| 版本 | 状态 | 源 ref | 构建标记 | 说明 |
|---|---|---|---|---|
| 1.11.8 | released | [`177dfee`](docs/VERSIONS.md) | `v-32688a6` | 移除启动动画组件 `brand-transition`，新增 `utils/gzip-json.js` |
| 1.11.5 | released | [`4e85c27`](docs/VERSIONS.md) | `v-8f16fbf` | 首个完整 UI 组件快照 |
| 1.11.6 | submitted | [`1bfacf0`](docs/VERSIONS.md) | `v-4b260fb` | 第二份完整快照；组件与样式内容与 1.11.5 相同 |

详细版本信息见 [docs/VERSIONS.md](docs/VERSIONS.md) 与 [versions/index.json](versions/index.json)。

## 目录结构

```text
xingtuji-ui/
├── README.md
├── LICENSE                  # MIT
├── NOTICE.md                # 版权与第三方素材说明
├── CHANGELOG.md
├── CONTRIBUTING.md
├── .github/workflows/verify.yml   # CI：逐版本跑验证脚本
├── docs/
│   ├── COMPONENTS.md        # 组件索引（依赖与业务标记）
│   ├── USAGE.md             # 如何复制到宿主小程序
│   ├── VERSIONS.md          # 版本目录与来源追溯
│   └── SECURITY.md
├── examples/ui-preview/     # 最小可编译示例工程
├── scripts/
│   ├── extract-version.mjs  # 从源仓库指定 ref 提取版本快照
│   └── verify-version.mjs   # 校验快照完整性、依赖闭包与敏感信息
└── versions/
    ├── index.json
    ├── 1.11.5/
    ├── 1.11.6/
    └── 1.11.8/
```

## 快速使用

1. 在 [docs/COMPONENTS.md](docs/COMPONENTS.md) 里选好组件，确认它的依赖列。
2. 按 [docs/USAGE.md](docs/USAGE.md) 把对应版本目录下的 `components/<name>/`、全局样式（`app.wxss` + `styles/`）复制进你的小程序工程。
3. 在页面或全局 `app.json` 里注册组件（`usingComponents`）。
4. 无依赖组件（20/25）开箱即用；带业务标记的 5 个组件需要宿主侧 mock 或等价实现。

## 验证

```bash
node scripts/verify-version.mjs versions/1.11.5
```

验证内容包括：manifest 校验和（逐文件 SHA-256）、组件四件套完整性、依赖闭包内部可解析（require / usingComponents / @import）、无 macOS 垃圾文件、无 AppID / 云环境 ID / 私钥 / 密钥 / 用户标识等敏感信息。CI 会对每个版本目录自动执行同一脚本。

## 许可证

代码以 [MIT](LICENSE) 许可发布。品牌名称与标识不属于 MIT 授权范围，第三方素材说明见 [NOTICE.md](NOTICE.md)。
