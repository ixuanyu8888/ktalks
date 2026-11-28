# 开聊口语

Expo / React Native 客户端位于 `app/`，Fastify / Prisma 服务端位于 `server/`。[产品规格](docs/ktalk_v2_1.md) 与[视觉基准](docs/ktalk_prd_v2_0_3.html)适用于两个构建。

| 安装名称 | iOS 配置 | Bundle ID | 运行方式 |
| --- | --- | --- | --- |
| 开聊口语 Dev | Debug | `com.kailiao.ktalk` | 保留 Expo 开发工具、Metro 和 Fast Refresh |
| 开聊口语 | Release | `com.kailiao.ktalk.release` | 内置 JavaScript 及资源，独立启动 |

两个版本使用同一套业务代码，默认请求 `https://mac-mini.tail5d6f34.ts.net:8443`。同一个账号共享服务端数据，首次打开另一个版本时，需要在该版本单独登录。真机的业务网络可使用移动网络和小火箭内置 Tailscale。日常使用 Release 时由 Mac mini 持续提供服务。

## 开发机准备

使用 Node.js 22、npm、本地 Xcode 和 CocoaPods。首次配置在 MacBook Air 上安装两边锁定的依赖。

```sh
npm ci --prefix app
npm ci --prefix server
npm --prefix server run db:generate
```

Xcode 使用团队 `MVZ73BXF25` 对应 Apple Account。iPhone 13 需要启用开发者模式，并在 Xcode 配对。编译入口会备份原有 `app/ios` 工程，并通过 Expo 配置和插件生成构建设置。团队及 Bundle ID 记录在 `app/ios-builds.json`。

## 日常开发

- `npm run dev:ios` 启动 Metro，打开已装的「开聊口语 Dev」并选择 Expo 打印的地址。端口被其他开发进程占用时，可以通过 `KTALK_METRO_PORT` 指定另一个端口。
- `npm run dev:ios -- --install` 在需要更新 Dev 原生代码、图标或重新签名时，构建并覆盖安装到已配对的 iPhone 13，然后启动 Metro。检测到同型号多台设备时，可用 `KTALK_IOS_DEVICE` 指定目标。
- Dev 可用 `KTALK_DEV_API_URL` 显式选择测试后端。默认使用远程业务 API。更换测试后端前使用独立的测试账号，避免把现有登录会话带入另一环境。脚本忽略 app 本地旧的 Expo 变量文件。
- 单独检查可运行 `npm --prefix app run typecheck`、`npm --prefix app run lint`、`npm --prefix server run typecheck` 和 `npm --prefix server test`。ESLint 把既有错误登记在 `app/eslint-suppressions.json`，新增错误会让检查失败。修复历史问题后，使用 ESLint 的 `--prune-suppressions` 同步缩小基线。

## 更新体验版

1. 在 Dev 验收，共享源码通过检查后提交。后端和客户端共同改动时，先验证现有 Release 与新后端的兼容性。
2. 在干净的 Git 提交运行 `npm run release:ios`。它检查 Mac mini 远程健康，运行检查，编译、签名、验证安装包并覆盖安装。手机缺席时，若本机有适用于该包的签名，脚本保留签名产物并提示仍待安装。
3. `--build-only` 仅构建签名产物，`--verify-build` 编译并检查无签名产物，用于隔离 Xcode 构建问题，`--reinstall` 在同一 Git 提交上复用上次签名构建的 Build Number，重新生成签名并覆盖安装。
4. 发布记录保存在 `.ktalk/Release.*/release.json`，安装包与日志在同目录。Build Number 默认按本地发布记录递增，更换开发机时按既有发布记录设置下一号 `KTALK_IOS_BUILD_NUMBER`。发布时通过 `KTALK_RELEASE_NOTES` 填写新增和修复，通过 `KTALK_BACKEND_COMPATIBILITY` 记录业务验证。
5. 手机验收时关掉 Metro，杀掉 App 后重开。关手机 Wi‑Fi，保留小火箭 Tailscale，检查登录、好友、聊天、一次语音收发及学习记录。MacBook Air 关机后重复打开一次。使用已有验收账号和少量真实操作。

Apple 免费 Personal Team 使用 Apple Development 签名。记录以构建产物内的描述文件为准。同一个 Bundle ID 和签名团队覆盖安装通常保留本地数据和登录凭证，服务端数据由 Mac mini 保存。遇到覆盖安装错误先核对身份与描述文件，保留原 App。现有提醒由手机本地调度，Personal Team 构建关闭未使用的 APNs 远程推送授权。

## 更新 Mac mini 后端

- `npm run deploy:server -- --check` 从干净提交运行类型检查与单测，再检查现有 `macmini` SSH 别名、主机指纹、实际 launchd 启动项及内外健康状态。
- `npm run deploy:server` 只发布已提交的 `server/` 内容。它在 Mac mini 创建带 Git Commit 的新目录，沿用现有环境及静态音频目录，在停旧进程前完成依赖、测试和数据库状态检查。它只切换 `com.ktalk.preview`，失败时恢复原启动项。
- `npm run deploy:server -- --rollback` 切回上一套服务端代码及启动项。回滚前仍应检查与现有客户端及数据库的兼容性。每次自动切换都会分别检查本机 API、HTTPS、PostgreSQL 和 Redis。
- 数据库结构或迁移文件发生改动时，自动发布会停在切换前。应先确定兼容的迁移顺序、备份并验证恢复方案，经明确授权后单独处理数据库，再部署经过验收的后端。
- `scripts/stage-macmini.sh` 与 `scripts/deploy-macmini.sh` 是初次迁移工具。日常发布使用上述入口。

Git 回滚应优先通过独立分支上的 `git revert` 保留历史。回退客户端功能时，在验证过的旧代码上使用相同 Release Bundle ID、团队和新的 Build Number 重新覆盖安装。
