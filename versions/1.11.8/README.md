# 星图记 UI 组件快照 · v1.11.8

- 发布状态：**released**
- 构建标记：`v-32688a6`
- 源仓库：`JohnChow90/primary-study-assistant`
- 源提交：`177dfeea06c4aefc88311b7a195064638e8f45d4`
- 提取时间：2026-12-03T01:02:21.368Z
- 组件数：24
- 文件数：131
- 总字节数：690153

## 目录结构

- `app.wxss` — 全局样式（CSS 变量与基础底座），通过 `@import` 引入 `styles/` 下的样式源文件
- `styles/` — 设计 token、黏土图标、主题样式源文件
- `components/` — 24 个 UI 组件原始源码（js/json/wxml/wxss 原样提取）
- `utils/` — 组件依赖闭包中的宿主工具模块（业务依赖组件需要）
- `data/` — 组件依赖闭包中的数据模块

## 组件清单

- `add-tip`
- `adv-entry`
- `app-button`
- `bottom-sheet`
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
