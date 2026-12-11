# Tine Fast Sync 0.1.0 · 原生兼容模块开发预览

## 基线和范围

- Tine 上游：`43591a6a16ab2c8147aa9c4309455c623596eadd`（master 快照；Cargo 工作区版本 0.9.3）。
- 对照 Fast Note Sync Service：`7a6c787`，参考其 docs/REST_API.md、docs/ws_api.md、docs/SyncProtocol.md，以及路由和 DTO 源码。
- 对照 Obsidian 客户端：`1bfb406`。
- 本阶段是原生模块第一切片，并非可安装 WASM 插件，也不是完整的实时同步产品。沿用 Tine 原仓库 AGPL-3.0-only 许可；未复制 Fast Note Sync 的 UI 或依赖其客户端代码。

## 已实现

1. Settings → Graph → Tine Fast Sync (experimental)：HTTPS 服务地址、Vault、REST 授权令牌。
2. REST GET /api/notes 分页列出远端 Markdown，GET /api/note 获取指定笔记。
3. 对照当前图谱 PageHost 的本地文本（包括尚未落盘的用户编辑），不依靠文件修改时间判定覆盖；基于全字节一致性判断“相同、远端独有、冲突”。
4. FNS 的 UTF-16 有符号 32 位哈希兼容；同时计算 SHA-256，避免把弱哈希作为安全覆盖依据。
5. 单个缺失文件经显式操作导入：再次下载，检查版本和 SHA-256 未变化，重新检查本地不存在，再经 Tine PagePlan + PageHost 的拒绝未保存输入机制发布。不会覆盖或删除已有笔记。
6. 限定 HTTPS、使用系统证书校验、不跟随重定向，令牌不写入图谱或配置，也不返回响应正文、请求 URL 或令牌到错误信息。切换知识库或关闭面板清理令牌。暂不适配自签名证书（可在系统信任中配置合规证书）。
7. 路径过滤阻止绝对路径、上级路径、隐藏目录、Windows 设备名、配置目录和非 Markdown 文件；最终由 Store 进行真实路径与文件身份校验。单响应最大 8 MiB。

## 如何编译/测试

在新目录获取上游源码并应用交付的补丁；勿在原有个人笔记目录进行试验。

```bash
git clone https://github.com/martinkoutecky/tine.git
cd tine
git checkout 43591a6a16ab2c8147aa9c4309455c623596eadd
git apply --check /path/to/tine-fast-sync-v0.1.patch
git apply /path/to/tine-fast-sync-v0.1.patch
npm ci
npx tsc --noEmit
bash scripts/test-fast-sync-core.sh
npm run test:render -- src/components/FastSyncSetting.test.tsx
npx tauri build
```

完整桌面构建需准备 Tauri 官方系统依赖、Rust/Cargo、Node 和 Tine 原有构建条件；Linux 需要 GTK/WebKitGTK 开发包。macOS/iOS 构建需 Xcode，iOS 实机分发另须苹果签名与 provisioning；Android 需 SDK/NDK、JDK 和签名；Windows 需 MSVC/WebView2。核心传输沿用 Tine 的 reqwest + 跨平台 TLS 实现：Windows Schannel，其余目标 rustls 系统证书验证。具体目标支持须后续 CI 及实机验证。

## NAS 联调方法

1. 不需要改动现有 Fast Note Sync 服务端。先在 FNS 中创建独立的测试 Vault（不要使用正式笔记库），准备两三篇 Markdown。
2. 在 FNS 管理界面创建或复制含 REST 读取权限的 API token（不应把真实 token 发给开发者）。
3. 打开自编译的 Tine，使用空白测试图谱，进入设置 → Graph → Tine Fast Sync (experimental)。
4. 输入 HTTPS 基础服务 URL（不是 WebSocket URL，不在末尾追加 /api）、Vault 名称、token。
5. 连通后查看清单，点击 Inspect；仅 remote-only 项可尝试 Import missing note。冲突项只提示，不覆盖。正式知识库必须先独立备份。

## 向完整产品迭代

| 版本切片 | 内容 | 安全门槛 |
|---|---|---|
| 0.1 | REST 连接、清单、比较、显式导入 | 本地已存在/路径危险/远端变化均拒绝 |
| 0.2 | 按 FNS WebSocket 文本协议连接 /api/user/sync、Authorization + ClientInfo；本机独立同步索引、重连续传、NoteSync/NoteModify/ACK、只传差异 | 用 manualMerge 策略和 baseHash，先实测并发提交、冲突和 ACK；双端持久基准仅在确认后更新 |
| 0.3 | 安全的已有文件下载、双向自动同步、离线重试、设备身份 | 通过 PagePlan revision + Input::Refuse，严格校验绑定、不得覆盖未保存修改；中断恢复测试 |
| 0.4 | 附件 chunk、文件夹、重命名、墓碑删除、Org、历史与回收站 | 二进制 SHA-256 验证、完整事务、删除冲突隔离、独立备份；Org 需适配 File 协议 |
| 0.5 | 桌面与手机跨平台 CI、后台前台生命周期、签名和打包 | 五大平台实机测试，iOS 后台受系统限制，不承诺应用关闭时持续联网 |

服务端已有 REST 写入接口，但尚未证明其支持端到端 CAS，故本版没有任何远端写操作。未来使用 WebSocket 的冲突协议，禁止简单按最新时间覆盖。未实现服务端部署/升级；复用已有 FNS 服务端。不要对同一知识库并行启用多个同步引擎，尤其在自动同步上线后。

## 开发环境验证（2026-12-10）

- Rust 同步模块独立 harness（使用真实 Tine Store / PageHost）：7 项通过，涵盖服务端哈希向量、弱哈希碰撞、恶意路径、三方比较/删除保守策略、REST DTO 解码、HTTPS URL 拒绝、不覆盖实际本地文件。
- TypeScript 类型检查通过；新增设置面板 2 项交互测试及原 Settings 13 项回归通过。
- Tine 原有写入路径静态审计 1 项通过，新写点纳入写入清单。
- 完整 Tauri 构建在 Linux 环境因缺少 glib-2.0 系统开发库被阻断；未生成安装包。
- 尚未对真实 Fast Note Sync 实例执行网络联调；REST 兼容性依据所列版本源码及 DTO fixture。其他操作系统尚未编译和实机验证。

## 315 权限错误排查

Tine Fast Sync 使用独立客户端标识 `TineFastSync`（X-Client），不是 ObsidianPlugin。请在 FNS 令牌管理中手动创建独立 API 令牌：协议 REST、客户端类型 TineFastSync、笔记读取（note_r）、允许访问测试 Vault。不要扩大原 Obsidian 令牌权限；无需写权限。旧预览版未发送客户端标识，若暂时测试旧版，独立只读令牌的客户端类型可设为 *，待升级后改为 TineFastSync。

315 也可能是 Vault 白名单不匹配；请核对名称（含大小写）。新版本按服务端 details 分类，同时不显示原始服务端详情，以避免泄漏路径和令牌等敏感信息。

## 下一阶段预览：分批导入与配置保存

在设置中可扫描当前页（最多100项），预览远端独有、相同、冲突的笔记，再显式导入该页的缺失项。每项仍由原有原生导入命令重新验证版本和 SHA-256，并拒绝覆盖已存在或正在编辑的页面。错误或用户停止后不再发起下一项；已完成的导入不会回滚，重新扫描后再继续。没有上传、自动同步、删除或附件同步。

点击 Save configuration 保存当前图谱的独立连接配置。macOS 使用系统钥匙串保存服务器、Vault 与令牌；其他平台仅在设备设置保存服务器和 Vault，令牌需在下次会话输入。切换服务器或 Vault 会清除当前令牌，避免误发送。Forget saved configuration 仅删除本机配置，不撤销服务端令牌，也不会删除笔记。首轮原先的「令牌不持久保存」说明以此节为准。钥匙串功能仍须通过 macOS 实机测试。
