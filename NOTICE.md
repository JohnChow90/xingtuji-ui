# NOTICE

本文件说明 xingtuji-ui 仓库的版权归属、来源边界与第三方素材。

## 代码来源

- 本仓库全部组件与工具代码提取自星图记（Xingtuji）微信小程序的私有开发仓库（`JohnChow90/primary-study-assistant`），按版本快照方式归档，每个版本可追溯至源仓库的 Git 提交（见 `versions/index.json` 与各版本目录内 `manifest.json` 的 `sourceCommit` 字段）。
- 代码以原样方式提取，不做美化、改写、编译或压缩。

## 版权归属

- **代码**：以 MIT 许可证授权（见 LICENSE），版权人 JohnChow90。
- **品牌**：「星图记」「Xingtuji」名称及相关品牌标识、Logo、商标归项目方所有，**不属于** MIT 授权范围。使用本项目代码时不得以星图记名义进行宣传或暗示官方关系。
- **图标**：组件 WXSS 中内联的 SVG data URI 图标（如 `celebrate-layer`、`fx-bubble` 中的描边图形）为项目方自行绘制的自有素材，随 MIT 一并授权。

## 明确不包含的内容

本仓库不包含以下内容，且这些内容从未进入任何版本快照：

- 小程序 AppID 与云开发环境 ID
- 云函数、数据库结构与业务上报数据
- 用户数据、用户标识（openId 等）的真实值
- 支付配置、广告密钥、线上密钥与访问令牌
- 课程内容数据文件（业务数据模块仅保留组件闭包所需的数据访问层代码）
- 真实二维码、品牌宣传图、未确认版权归属的第三方素材

## 第三方代码

- `versions/*/utils/pako.js`：为 [Pako](https://github.com/nodeca/pako)（zlib for JavaScript，MIT License，Copyright (c) 2014-2017 by nodeca 及贡献者）的浏览器打包副本。该副本在源仓库打包时未保留原始版权头，此处依 MIT 许可证要求补充版权归属说明。Pako 自身适用 MIT 许可证。

## 授权边界

MIT 许可证仅覆盖项目方自有代码与上文明确声明为自有素材的内容。任何来源不明、无法确认版权归属的第三方素材均不纳入本仓库；如发现未声明的第三方素材，请按 `docs/SECURITY.md` 中的方式联系仓库维护者处理。
