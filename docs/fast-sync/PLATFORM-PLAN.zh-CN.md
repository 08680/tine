# Tine Fast Sync 全平台开发与发行规划

适用仓库：08680/tine。上游：martinkoutecky/tine。开发主线：fast-sync/develop。
原则：master 保持与上游同步；增强代码在独立分支开发，避免破坏原有笔记库。未通过测试不得发布。不要提交私人知识库、FNS token、签名密钥或真实服务器凭证。

## 版本与验收

| 阶段 | 交付 | 验收 |
|---|---|---|
| 0.1 | REST 连接、清单、比较、仅缺失页导入 | 核心 tests、原生 UI、真实服务端独立测试 vault |
| 0.2 | WSS 协议、持久同步基准、断线重连与 ACK | 多设备写入顺序、重复 ACK、断网、服务器拒绝测试 |
| 0.3 | 自动双向增量同步 | 本地未保存编辑、并发冲突、退出恢复、禁止误删 |
| 0.4 | 附件、文件变更、历史、冲突管理 | 大文件、改名、中文路径、case-folding、恶意路径、备份恢复 |
| 0.5 | 跨平台发布候选 | 每平台构建通过且使用测试 vault 实机验收；签名按实际平台条件配置 |

## 平台矩阵

| 平台 | 开发检查 | 最终发行 | 外部依赖 |
|---|---|---|---|
| Windows | x64 原生 CI，后续 ARM64 | MSI/NSIS 或便携版 | Windows 签名证书可选，未签名需明确标识 |
| macOS | 原生 CI、后续 Intel 和 Apple Silicon 通用 | DMG | 开发者 ID 签名、公证（如公开分发） |
| Linux | x64 原生 CI，后续 ARM64 | AppImage/DEB | GTK/WebKitGTK |
| Android | ARM64 原生 Rust 编译，后续模拟器/实机 | APK | 独立应用 ID、稳定签名密钥 |
| iPhone/iPad | Rust device/simulator 编译，后续 Xcode simulator | 签名 IPA/TestFlight | Apple 开发者账号、证书、provisioning、Bundle ID、App Group |

## 自动化

新增 Fast Sync platform checks 工作流，push 到 fast-sync/develop 或手动触发。仅做五平台编译门禁和桌面测试，不会发布 Releases，也不会调用上游作者的签名服务。iOS 与 Android 首版仅编译门禁，不代表安装、实机验证成功。Fork 首次运行可能需要所有者在 Actions 启用。后续发布前需单独设计 Fork 的应用标识、签名、更新源和发行工作流；不得沿用上游作者的更新公钥或更新地址给增强版自动更新。

正式发布使用独立 tag（例如 fast-sync-v0.3.0）和 GitHub Releases；必须核对 commit、生成构建摘要、SHA256 和测试结果。默认不自动公开发布；先生成私用的 Actions artifacts，所有者确认后再发布。

## 测试和回滚

全部新同步功能默认关闭，不允许与现有 Git/Syncthing 等共用同一正式 vault。真实联调先建独立测试 vault。升级前制作独立备份。失败时回退到最后一个通过验证的版本，不覆盖原笔记。所有冲突保存双方版本，只有用户明确确认才允许删除；任何断网均不推进未确认的同步基准。

## 维护

定期获取 upstream/master，审查变更后合并到 fast-sync/develop。解决冲突并运行五平台门禁；每次合并都做复盘和变更说明。上游的正式发行及发布工作流不在 Fork 中直接使用，除非完成独立身份和签名系统配置。

## CI 查看入口

开发分支：`fast-sync/develop`。构建运行记录见 https://github.com/08680/tine/actions 。首次创建分支后如没有自动运行记录，应检查 Fork 的 Actions 是否已启用；分支后续提交按 push 事件触发五平台门禁。通过门禁不等同于已经发布可安装包。
