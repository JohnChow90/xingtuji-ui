# 星图记 UI 组件快照 · v1.11.6

- 发布状态：**submitted**
- 构建标记：`v-4b260fb`
- 源仓库：`JohnChow90/primary-study-assistant`
- 源提交：`1bfacf0887177abb391e8fe73bd972a64ca68e44`
- 提取时间：2026-11-27T14:30:47.478Z
- 组件数：25
- 文件数：134
- 总字节数：763470

## 目录结构

- `app.wxss` — 全局样式（CSS 变量与基础底座），通过 `@import` 引入 `styles/` 下的样式源文件
- `styles/` — 设计 token、黏土图标、主题样式源文件
- `components/` — 25 个 UI 组件原始源码（js/json/wxml/wxss 原样提取）
- `utils/` — 组件依赖闭包中的宿主工具模块（业务依赖组件需要）
- `data/` — 组件依赖闭包中的数据模块

## 组件清单

- `add-tip`
- `adv-entry`
- `app-button`
- `bottom-sheet`
- `brand-transition`
- `celebrate-layer`
- `checklist-entry`
- `empty-state`
- `entry-card`
- `feedback-panel`
- `fx-bubble`
- `learning-result-panel`
- `option-card`
- `page-header`
- `paywall`
- `practice-book-switcher`
- `practice-level`
- `practice-turn`
- `reward-overlay`
- `rules-tip`
- `section-heading`
- `share-button`
- `share-sheet`
- `star-progress`
- `task-card`

## 业务依赖组件

以下组件依赖宿主小程序的 `utils` / CloudBase / 业务状态，不能宣称零配置可移植：

- add-tip、checklist-entry、paywall、practice-level、share-sheet

## 使用方式

见仓库根目录 `docs/USAGE.md`。组件源码为原样提取（不做美化或改写），文件清单与校验和见 `manifest.json`。
