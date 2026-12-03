# VERSIONS — 版本目录

每个版本目录自包含：包含该版本全部组件、全局样式与依赖闭包，不使用跨版本软链接。组件源码从星图记源仓库的指定 Git ref 原样提取，`manifest.json` 记录逐文件字节数与 SHA-256。

## 版本表

| 版本 | 发布状态 | 源 ref | 源 commit（完整 SHA） | 构建标记 | 组件数 | 文件数 | 总字节 |
|---|---|---|---|---|---:|---:|---:|
| 1.11.8 | released（已发布，2026-12-03） | `177dfee` | `177dfeea06c4aefc88311b7a195064638e8f45d4` | `v-32688a6` | 24 | 131 | 690,153 |
| 1.11.5 | released（已发布） | `4e85c27` | `4e85c271047832ae611c242fa683bd1c4d44ca95` | `v-8f16fbf` | 25 | 134 | 763,470 |
| 1.11.6 | submitted（已提审，2026-11-27） | `1bfacf0` | `1bfacf0887177abb391e8fe73bd972a64ca68e44` | `v-4b260fb` | 25 | 134 | 763,470 |

机器可读索引见 [versions/index.json](../versions/index.json)。

## 发布状态说明

- `released`：该版本已在微信小程序线上发布。
- `submitted`：该版本已提交微信审核、尚未发布。**submitted 快照不承诺与最终线上版本一致**；审核通过后由维护者确认并更新状态。

## 源仓库

- 仓库：`JohnChow90/primary-study-assistant`（私有开发仓库）
- 提取工具：`scripts/extract-version.mjs`（只从指定 ref 读取，不读工作区）
- 校验工具：`scripts/verify-version.mjs`（CI 自动执行；新增版本须在脚本的 `EXPECTED_COMPONENTS` 登记该版本组件数）

## 版本间差异

- 1.11.6 → 1.11.8：移除启动动画组件 `brand-transition`（4 个文件），新增 `utils/gzip-json.js`；`app.wxss`、`components/paywall/index.js`、`data/classics-embed.js`、`data/poems-origin-embed.js`、`utils/track.js` 共 5 个文件更新，其余 125 个文件 SHA-256 不变（2026-12-03 对账）。
- 1.11.5 → 1.11.6：源变更聚焦首页新用户流程与诵读页结构收口，**组件与样式文件内容不变**（两份快照 134 个文件逐文件 SHA-256 完全一致，2026-11-27 对账确认）；1.11.6 作为独立完整快照归档，便于按线上版本精确引用。
