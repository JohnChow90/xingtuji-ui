# CONTRIBUTING

欢迎 issue 与 PR。本仓库是**按版本归档的源码快照仓库**，贡献规则与常规组件库不同。

## 组件源码（versions/ 目录）

`versions/` 下的组件、样式与依赖代码**不接受手工编辑**。它们的唯一合法来源是从星图记源仓库的指定 Git ref 重新提取：

```bash
node scripts/extract-version.mjs \
  --source <星图记源仓库路径> \
  --ref <git-ref> \
  --version <x.y.z> \
  --output versions/<x.y.z> \
  --release-status <released|submitted> \
  --build-tag <v-xxxxxx>
```

如果你发现某个版本快照里的代码问题：

1. 该问题通常源自上游源仓库，请先在 issue 里描述问题与所在版本；
2. 修复应发生在源仓库的新版本提交中；
3. 源仓库发布新 ref 后，由维护者提取新版本快照并更新 `versions/index.json`、`docs/VERSIONS.md`、`CHANGELOG.md`。

不接受任何不携带 `manifest.json`（含逐文件 SHA-256）佐证的 `versions/` 内容改动。

## 脚本、文档与示例

以下内容可以直接提 PR：

- `scripts/`（extract / verify 脚本）
- 根文档与 `docs/`
- `examples/`
- `.github/`

## 提交前自检

```bash
node scripts/verify-version.mjs versions/<version>
```

必须全绿（退出码 0）。CI 会对每个版本目录自动执行同一检查。

## 禁止提交的内容

见 `docs/SECURITY.md`：任何真实 AppID、云环境 ID、密钥、令牌、用户数据都会被验证脚本拦截。
