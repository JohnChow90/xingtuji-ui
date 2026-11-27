# Changelog

本仓库的变更以「版本快照」为单位。组件源码变更只能通过从源仓库重新提取新版本快照产生（见 CONTRIBUTING.md）。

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
