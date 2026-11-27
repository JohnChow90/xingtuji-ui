# SECURITY

## 仓库边界

本仓库只包含星图记小程序的 UI 组件源码快照、全局样式、示例与工具脚本。以下内容**永不入库**：

- 小程序 AppID（`touristappid` 或空占位除外）
- 云开发环境 ID
- 云函数、数据库结构、课程内容数据
- 用户数据与用户标识（openId、unionId、手机号等）
- 支付配置、广告位 ID、密钥、访问令牌、私钥
- 真实二维码与未确认版权的素材

## 自动防线

`scripts/verify-version.mjs` 对每个版本快照执行：

1. manifest 逐文件 SHA-256 对账；
2. 组件四件套与依赖闭包内部可解析；
3. 垃圾文件检查（`._*`、`.DS_Store`、`node_modules`、`miniprogram_npm`，以 git 追踪文件为准）；
4. 敏感信息扫描：源仓库 AppID、云环境 ID、私钥标记、`SecretKey` / `apiKey` / 访问令牌赋值模式、openId 字面值。

CI（`.github/workflows/verify.yml`）对每个版本目录自动执行同一脚本，任一项失败即阻断合并。

## 贡献者注意

- 不要在 issue、PR 描述或截图中粘贴真实凭证与用户数据。
- 新增示例或文档时，AppID 一律使用 `touristappid` 或留空。
- 引入任何第三方代码必须在 `NOTICE.md` 登记来源与许可证。

## 报告漏洞

如在本仓库发现敏感信息泄露或安全问题，**请勿公开提 issue**，请通过 GitHub 私有安全咨询（Security Advisories）或私信仓库维护者报告。确认后会尽快移除相关内容并评估历史影响。
