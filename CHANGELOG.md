# Changelog

本仓库的变更以「版本快照」为单位。组件源码变更只能通过从源仓库重新提取新版本快照产生（见 CONTRIBUTING.md）。

## [1.11.8] - 2026-12-03

### Added

- 新增 `versions/1.11.8/` 第三份完整快照。
  - 源 ref `177dfee`（commit `177dfeea06c4aefc88311b7a195064638e8f45d4`），构建标记 `v-32688a6`。
  - 发布状态：`released`（该版本于 2026-12-03 在微信小程序全量发布）。
  - 24 个组件（96 个原始组件文件）、全局样式、依赖闭包（28 个 utils 模块、2 个 data 模块），共 131 个文件、690,153 字节。
- `utils/gzip-json.js`：组件依赖闭包新增的宿主工具模块。
- `versions/index.json`、`docs/VERSIONS.md`、`docs/COMPONENTS.md`、README 补充 1.11.8 条目。

### Changed

- 相对 1.11.6：`app.wxss`、`components/paywall/index.js`、`data/classics-embed.js`、`data/poems-origin-embed.js`、`utils/track.js` 共 5 个文件更新；其余 125 个文件 SHA-256 不变。
- `scripts/verify-version.mjs`：组件目录数改为按版本登记（`EXPECTED_COMPONENTS`：1.11.5 / 1.11.6 = 25，1.11.8 = 24），不再写死 25。
- `scripts/extract-version.mjs`：版本 README 的组件数改为按实际提取结果生成。

### Removed

- `components/brand-transition/`（启动动画组件，源仓库 2026-11-30 全量撤除）。

## [1.11.6] - 2026-11-27

### Added

- 新增 `versions/1.11.6/` 第二份完整快照。
  - 源 ref `1bfacf0`（commit `1bfacf0887177abb391e8fe73bd972a64ca68e44`），构建标记 `v-4b260fb`。
  - 发布状态：`submitted`（该版本于 2026-11-27 提交微信审核，尚未发布）。
  - 25 个组件（100 个原始组件文件）、全局样式、依赖闭包，共 134 个文件、763,470 字节。
  - 本版源变更聚焦首页新用户流程与诵读页结构收口，组件与样式内容与 1.11.5 完全相同（逐文件 SHA-256 对账一致）。
- `versions/index.json`、`docs/VERSIONS.md` 补充 1.11.6 条目。

## [1.11.5] - 2026-11-26

### Added

- 初始发布：首个完整 UI 组件快照。
- `versions/1.11.5/`：25 个组件（100 个原始组件文件）、全局样式（`app.wxss` + `styles/`）、组件依赖闭包（27 个 utils 模块、2 个 data 模块），共 134 个文件。
  - 源 ref `4e85c27`（commit `4e85c271047832ae611c242fa683bd1c4d44ca95`），构建标记 `v-8f16fbf`。
  - 发布状态：`released`。
- 版本提取与验证脚本：`scripts/extract-version.mjs`、`scripts/verify-version.mjs`。
- 根文档：README、LICENSE（MIT）、NOTICE、CHANGELOG、CONTRIBUTING、docs/（COMPONENTS / USAGE / VERSIONS / SECURITY）。
- 最小示例工程 `examples/ui-preview/`。
- CI workflow：对每个版本目录自动执行验证脚本。
