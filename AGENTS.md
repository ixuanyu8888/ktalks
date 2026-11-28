# 开聊口语（ktalks）开发规范

## 源码与产品

- `app/` 是唯一客户端业务源码，`server/` 是唯一后端业务源码。Dev 和 Release 是同一客户端的构建配置。所有功能、UI、学习逻辑及修复修改共享源码。
- 遵守 [产品规格 v2.1](docs/ktalk_v2_1.md)、[原版交互与视觉基准](docs/ktalk_prd_v2_0_3.html) 以及后续已确认的产品决策。技术改动应保留既有界面、交互和功能。
- 优先自动完成终端、Git、构建及部署操作。苹果账号授权、手机确认、物理连接等确需人工时才通知产品负责人。未经授权不得购买服务或产生费用。

## iOS

- Dev 用 Debug，名称「开聊口语 Dev」，Bundle ID `com.kailiao.ktalk`。Release 用 Release，名称「开聊口语」，Bundle ID `com.kailiao.ktalk.release`。固定签名团队 `MVZ73BXF25`。未经用户同意不得更改 Bundle ID 或团队。
- 平时通过 `npm run dev:ios` 启动 Metro 并验收。只有收到更新体验版、更新 Release、将最新功能安装到手机或同等明确指令，才执行 Release 构建和覆盖安装。
- Release 内置 JavaScript 和必要资源，独立于 Metro、Expo Development Launcher 和 MacBook Air。两个版本通过 Mac mini 共用账号、好友、聊天和学习记录，各自保留登录凭证和本地缓存。
- 默认业务 API 为 `https://mac-mini.tail5d6f34.ts.net:8443`，变更前验证新地址。Metro 地址由 Expo 单独提供。禁止把业务 API 填入开发服务器选择页。
- 本项目通过 Expo 配置及插件管理生成的 iOS 工程。检查并备份现有原生改动；禁止未经检查和备份执行清理式 Prebuild。设备构建使用本地 Xcode 自动签名。
- 发布记录应保存版本号、Build Number、时间、Git Commit、变更、后端兼容性、测试、签名到期与安装结果。分开报告代码修改、编译、签名、安装和实机业务测试。以实际结果为准。

## 后端与 Git

- Mac mini 是日常体验后端。遵守向后兼容，先验证旧 Release 与新 API 的配合，再发布后端。共同更新时先验证并部署兼容服务端，再更新客户端。
- 复用 `npm run deploy:server`，保留上一个可用版本和回滚能力。数据库变更应单独核查兼容性、备份及回滚，禁止未经确认执行破坏性操作。
- 禁止提交密钥、私钥或含敏感值的环境文件。真实联调使用实际服务，Mock 结果按 Mock 报告。
- 用独立 Git 分支和有针对性的提交管理改动。保护未提交的用户修改。保留明确的 Git 和部署回滚点。遵照 [README](README.md) 中的构建、部署与更新入口。
