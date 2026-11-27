# ui-preview 示例工程

星图记 UI 组件的最小可编译示例，改编自源仓库 `pages/ui-preview`（v1.11.5 快照）。

## 内容

- 覆盖 12 个零业务依赖组件的常用状态（app-button、page-header、task-card、entry-card、adv-entry、star-progress、option-card、feedback-panel、empty-state、reward-overlay、bottom-sheet、section-heading）。
- 全部数据为 mock，无网络请求、无登录态、无 CloudBase 依赖。
- `app.wxss` 与 `styles/` 来自 v1.11.5 快照，演示全局样式的引入方式。
- 5 个业务依赖组件（add-tip、checklist-entry、paywall、practice-level、share-sheet）不在本示例中，见根 README 与 docs/COMPONENTS.md。

## 使用

1. 用微信开发者工具「导入项目」选择本目录；
2. `project.config.json` 的 `appid` 为 `touristappid` 占位——导入若提示 AppID 无效，替换为你自己的 AppID 或使用测试号；
3. 普通编译即可看到组件预览页。

## 编译验证记录

- 2026-11-27：微信开发者工具（基础库 3.18.0）普通编译通过，`pages/ui-preview/ui-preview` 渲染正常，console 无 error。（验证时临时替换了有效 AppID，仓库文件始终保持 `touristappid`。）
