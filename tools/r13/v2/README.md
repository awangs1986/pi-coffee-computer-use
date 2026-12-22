# R13.1 对 PI Coffee V2 的接入与验收

**当前入口为 [Mac 首次设置](mac-setup.md)。** 基线为 PI-COFFEEV2 的 42d0e85de84191234bd33a0530cdf170b34185a6。完整补丁 `PI-Coffee-R13.1.1-V2-42d0e85.patch` 内含新版 0.11.2、依赖锁、Web、Host 及新增测试。应用后无需下面的 R13 历史补丁。构建前按 [制品说明](../DEPLOY.md) 在 Host 配置向导和相应 Mac 官方原包，启动或授权由用户在 Web 端设置。未改现网或 V2 原仓。

```sh
git apply --check /path/to/PI-Coffee-R13.1.1-V2-42d0e85.patch
git apply /path/to/PI-Coffee-R13.1.1-V2-42d0e85.patch
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run lint
npm run build
npm test -- test/mac-setup.test.ts test/mac-setup-ui.test.ts test/r13-desktop.test.ts test/desktop-r10.test.ts test/coffee-tools.test.ts test/runner-desktop-permission.test.ts test/runners-http.test.ts test/runners-ui.test.ts test/runner-guidance.test.ts test/runner-native.test.ts test/runner-only.test.ts test/runner-ssh.test.ts
```

仅用仓库源码还原时，从 42d0e85 开始，将 tools/r12/v2 的 src、test、docs 置入对应位置，再依次应用 tools/r12/v2/host-server.patch、本目录的 host.patch、mac-setup.patch、0.11.2-from-42d0e85-package.patch。将 src/host/desktop-r10.ts、test/desktop-r10.test.ts 和 test/r13-desktop.test.ts 的 0.11.0 版本更新到 0.11.2。将交付的 0.11.2 安装包放在 vendor/pi-coffee-desktop-provider-0.11.2.tgz。自行重打包时须按实际制品更新锁文件的 SHA-512。0.11.2 从同一份 R12 原包构建。Mac 原生向导单独交付。

# 归档 · R13 0.11.0 基线

## 从 42d0e85 安装

从 PI-COFFEEV2 的 42d0e85de84191234bd33a0530cdf170b34185a6 新建独立检出。交付包的 `PI-Coffee-R13-V2-42d0e85.patch` 已包含 0.11.0 安装包、依赖锁及 R12 基线改动。应用前保留原环境和现有数据。只在准备好的测试机上安装与测试。

```sh
git apply --check /path/to/PI-Coffee-R13-V2-42d0e85.patch
git apply /path/to/PI-Coffee-R13-V2-42d0e85.patch
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run lint
npm run build
npm test -- test/r13-desktop.test.ts test/desktop-r10.test.ts test/coffee-tools.test.ts test/runner-desktop-permission.test.ts test/runners-http.test.ts test/runners-ui.test.ts test/runner-guidance.test.ts test/runner-native.test.ts test/runner-only.test.ts test/runner-ssh.test.ts
```

上述离线安装需要已按锁文件准备的 npm 缓存，不包含在 Linux 桌面助手的制品包中。Linux 构建还需要 Node 的对应 C 头文件和原生编译工具链。测试通过后再按 [R13 配置](../README.md)及[制品表](../DEPLOY.md)准备独立 Work。未向正式服务发布。

## 只从增量文件还原

若从原始 42d0e85 开始，将本仓 tools/r12/v2 下的 src、test、docs 按目录层级加入临时工作树，应用该目录的 host-server.patch。再应用本目录的 from-42d0e85-package.patch 和 host.patch，放入 `vendor/pi-coffee-desktop-provider-0.11.0.tgz`。该锁文件对应 154 实际构建的包，SHA-256 以 [154 证据](../../../progress/154/r13-development/evidence.json) 为准。自行重打包后若字节不同须重算锁文件的 SHA-512。使用完整补丁时跳过整节。

## 从已含 R12 的副本检查代码差异

`host.patch` 的基线为 V2 的 `42d0e85` 加完整 R12 候选补丁。请在独立检出目录应用。补丁只包含 Web、Host、Runner 和测试，接入方同时需要装配 R13 的 `@pi-coffee/desktop-provider@0.11.0` 及对应锁文件。旧的 0.10.0 包不能代替。此目录不修改线上 Host、已部署账号或运行中的授权。

```sh
git apply --check /path/to/tools/r13/v2/host.patch
git apply /path/to/tools/r13/v2/host.patch
```

- Work 账号共用一台测试电脑。Web 允许选择 Windows、Linux 或 macOS。WSL 仍经 Windows 连接。个人 SSH 协助和普通 Chat 没有桌面授权。改系统、连接或凭据后旧授权失效。
- 仍使用同一个桌面授权开关。只读、只后台等限制在选择设备、启用插件、授权之前也可生效，并可跨轮次及服务重启保留。任务明确解除限制仍走原有机制。普通对话和搜索不会连接桌面。
- Windows 延用 `COFFEE_DESKTOP_ASSETS` 和原有显示恢复配置。POSIX 由 Host 设置 `PI_COFFEE_DESKTOP_POSIX_FILE` 指向私有策略，交给 provider 按账号、目标版本及平台核验。可以单独启用 POSIX。设置 `PI_COFFEE_DESKTOP_SSH=off` 关闭桌面接入。原任务白名单继续适用。
- POSIX 连接只交给已核验的私有回调。读取连接后再次确认任务、目标和授权，随后才允许连接，不在 Runner 写队列中等待网络。Windows 的 RDP 初始化与 POSIX 隔离。
- 首次派发前记录待归还状态，正常收尾等待关闭。若进程退出或未取得回执，下一轮首次 `desktop.status` 的 `previousStop` 返回 `confirmed:false` 和 `reason:stop_unknown`。记录按账号、任务、代次、用途和目标版本分开，不把旧设备的成功回执算给新设备。未决写入和并发由外层 provider 处理。查询回执不授予输入权，也不会自动重放操作。

## 在隔离测试机复现

预备 Node 22.19 以上、Git、GNU tar、R12 后的 V2 源码快照、R12 provider 的原始 npm 压缩包和离线依赖目录。后者应有 TypeScript 5.9、typebox、ws、@types/node、@types/ws 和 undici-types。保留本项目 `tools/r13` 的目录层级。

```sh
PI_COFFEE_V2_SOURCE=/path/to/r12-v2 \
PI_COFFEE_V2_DEPS=/path/to/node_modules \
PI_COFFEE_R12_TGZ=/path/to/pi-coffee-desktop-provider-0.10.0.tgz \
node tools/r13/v2/verify.mjs
```

脚本在临时副本应用增量，检查 Web 脚本语法，以 R13 类型声明和 R12 Windows 声明核查五个改动的 Host 模块与新增测试。在临时副本中仅把该测试的 Vitest 入口替换成 node:test，保留真实 Runner、工具注册表、本地 HTTP 及磁盘授权，通过受控会话测试桌面边界。源快照不作改动。

该脚本在 154 独立通过 9 项。另一次从完整补丁构建的 V2 已通过离线安装、lint、所有工作区构建及上表 10 个文件共 63 项测试，其中包含这 9 项。编译产物经实际 CoffeeTools HTTP 和 SSH 接回原 GNOME 登录。详见 [154 结果](../../../progress/154/r13-development/README.md)。生产网页自主任务和 macOS 实机未运行。
