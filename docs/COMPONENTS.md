# COMPONENTS — 组件索引

1.11.5 / 1.11.6 共 25 个组件（100 个原始组件文件）；**1.11.8 起为 24 个**（移除启动动画组件 `brand-transition`，其余组件不变）。每组件 js/json/wxml/wxss 四件套。文件清单与校验和见各版本 `manifest.json`。

**业务依赖组件**（5 个）依赖宿主小程序的 `utils` / CloudBase / 业务状态，不能宣称零配置可移植：`add-tip`、`checklist-entry`、`paywall`、`practice-level`、`share-sheet`。其余组件在提供全局样式（可选）后可独立使用（1.11.6 为 20 个，1.11.8 为 19 个）。

| 组件 | 说明 | 本地 require 依赖 | usingComponents | 业务依赖 |
|---|---|---|---|---|
| add-tip | 加桌引导弹窗（已加桌识别 + 埋点） | `utils/add-tip.js`、`utils/track.js` | — | **是** |
| adv-entry | 高级探索窄条卡（飞花令/成语接龙折叠区入口） | — | — | 否 |
| app-button | 主/次/危险/文字按钮（四态） | — | — | 否 |
| bottom-sheet | 底部面板 | — | — | 否 |
| brand-transition | UI 焕新过渡动效（去 Logo 版）— **1.11.8 起移除**，仅存在于 1.11.5 / 1.11.6 | — | — | 否 |
| celebrate-layer | 完成庆祝动效层（内联 SVG 礼花） | — | — | 否 |
| checklist-entry | 课标必背清单入口卡片 | `utils/checklist-repository.js`、`utils/poetstar-core.js` | — | **是** |
| empty-state | 空态/断网/错误占位 | — | app-button | 否 |
| entry-card | 探索入口卡 | — | — | 否 |
| feedback-panel | 答案解析/对错反馈面板 | — | app-button | 否 |
| fx-bubble | 单题反馈气泡（内联 SVG 勾/叉） | — | — | 否 |
| learning-result-panel | 完成页统一结果面板 | — | — | 否 |
| option-card | 答题选项 | — | — | 否 |
| page-header | 页头 | — | — | 否 |
| paywall | 付费墙面板（星图记当前版本付费墙关闭） | `utils/pay.js`、`utils/poem-access.js`、`utils/track.js` | bottom-sheet、app-button | **是** |
| practice-book-switcher | 课内练习·统一册选择器 | — | — | 否 |
| practice-level | 闯关练习关卡组件（三玩法共用） | `utils/fx.js`、`utils/poem-origin.js`、`utils/share-thumb.js` | fx-bubble、celebrate-layer、share-button、option-card、feedback-panel | **是** |
| practice-turn | 双人回合组件（飞花令/成语接龙共用） | — | — | 否 |
| reward-overlay | 点亮/完成奖励层 | — | app-button | 否 |
| rules-tip | 玩法规则说明卡 | — | — | 否 |
| section-heading | 区块标题 | — | — | 否 |
| share-button | 「立即分享」入口按钮（原生 open-type 分享） | — | — | 否 |
| share-sheet | 全局分享「双出口」统一面板 | `utils/share-poster.js`、`utils/track.js` | — | **是** |
| star-progress | 本周打卡日历 | — | — | 否 |
| task-card | 今日任务主卡 | — | — | 否 |

## 依赖闭包

带 `utils/...` 依赖的组件，其依赖文件已包含在同版本快照的 `utils/` 目录中（含传递依赖，共 27 个模块）；`utils/poem-origin.js` 引用的数据模块在 `data/` 目录（2 个）。复制组件时需按 `docs/USAGE.md` 一并复制对应 `utils/`、`data/` 文件。

`utils/pako.js` 为第三方库 Pako 的打包副本（MIT），见 NOTICE.md。

## 样式

组件自身样式独立在 `components/<name>/index.wxss`；全局主题 token、黏土图标与品牌底座在 `app.wxss` 与 `styles/`（4 个样式源文件）中，按 `styleIsolation: apply-shared` 约定由宿主全局样式生效。主题类（`.theme-warm` 等）定义在 `app.wxss`。
