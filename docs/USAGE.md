# USAGE — 如何在宿主小程序中使用

## 1. 选择版本

在 [versions/index.json](../versions/index.json) 与 [docs/VERSIONS.md](VERSIONS.md) 中确认可用版本与发布状态（released / submitted）。按需选择一个版本目录，例如 `versions/1.11.5/`。

## 2. 复制组件

把选中的组件目录复制到你的小程序工程：

```text
<你的小程序>/
└── components/
    └── app-button/        # components/<name>/ 整目录复制
        ├── index.js
        ├── index.json
        ├── index.wxml
        └── index.wxss
```

带 `usingComponents` 的组件（如 `empty-state` 依赖 `app-button`）需要把被引用组件一并复制，见 [COMPONENTS.md](COMPONENTS.md) 的依赖列。

## 3. 注册组件

页面级注册（`页面.json`）：

```json
{
  "usingComponents": {
    "app-button": "/components/app-button/index"
  }
}
```

或全局注册（`app.json`）：

```json
{
  "usingComponents": {
    "app-button": "/components/app-button/index"
  }
}
```

## 4. 引入全局样式（可选但推荐）

组件按 `styleIsolation: apply-shared` 设计，主题 token 与品牌底座来自全局样式：

- 复制 `versions/<x.y.z>/app.wxss` 到你的工程根目录（或合并进现有 `app.wxss`）；
- 复制 `versions/<x.y.z>/styles/` 整目录（4 个 `.wxss`：tokens、黏土主题、图标、`poetstar-sky`）；
- `app.wxss` 通过 `@import "styles/xxx.wxss"` 引用上述文件，需保持相对路径；
- 主题类（`.theme-warm` / `.theme-tianshui` / `.theme-qunqing`）定义在 `app.wxss`，宿主页面根容器按需挂载 `theme-{{themeId}}`。

不引入全局样式时，组件结构可正常渲染，但主题色与设计 token 会缺失。

## 5. 业务依赖组件的处理

`add-tip`、`checklist-entry`、`paywall`、`practice-level`、`share-sheet` 依赖宿主 `utils/`（埋点、付费状态、清单数据、分享海报等）。两种处理方式：

1. **一并复制依赖闭包**：把同版本快照 `utils/`、`data/` 中对应文件复制进你的工程，并按宿主业务自行实现其内部对 CloudBase / 存储的调用——这部分逻辑与星图记业务耦合，仓库不保证开箱可用；
2. **仅取 UI**：复制组件并 mock 其依赖模块的导出接口（参考各组件 index.js 头部的属性与事件说明）。

`examples/ui-preview/` 演示了方式 2 的最小做法。

## 6. 验证

复制完成后，在微信开发者工具中普通编译确认无模板/样式错误；仓库内快照本身的完整性用：

```bash
node scripts/verify-version.mjs versions/<x.y.z>
```
