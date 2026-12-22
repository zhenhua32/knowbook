# KnowBook

KnowBook 是一款专注本地单人编辑的知识管理桌面应用，使用 Electron、React、TypeScript 和 SQLite 构建。当前核心形态包括文档树、块编辑器、双向链接、结构化 Database、AI 辅助、Markdown 备份恢复、网页剪藏和本地插件。

同步功能面向同一用户在不同设备之间的数据同步。KnowBook 不提供多人协作、团队工作区、成员权限或协作评论／建议审阅流程；这些功能不属于产品规划和完成度统计范围。

## 当前能力

- 文档树：创建、重命名、移动、删除、收藏。
- 完整搜索：搜索标题、路径、摘要和正文，支持目录、块标签、内容类型、更新时间筛选，关键词匹配方式、排序、分页和具名保存检索；`Ctrl/Cmd + K` 快速搜索可进入全部结果。
- 模板与快速记录：内置会议纪要、读书笔记和项目复盘模板，支持把当前草稿保存为自定义模板；应用内可用 `Ctrl/Cmd + Shift + N` 快速记录 Markdown。
- 块编辑器：标题、段落、待办、引用、列表、代码、公式、分割线，以及嵌套、拖拽、多块操作、撤销和重做。
- 文档关系：`[[文档名]]`、`[[路径]]`、块引用、出链和反向链接。
- Database 工作台：统一管理“全部文档”和自定义数据库，支持 Table / Board / Cards、字段抽屉、组合筛选、多字段排序、分组、完整保存视图和批量编辑。
- 自定义记录：必填标题、可选关联文档、详情抽屉和 Markdown 备份恢复。
- AI：OpenAI-compatible Chat Completions、文档问答、选区改写、自动摘要和本地关键词相关笔记检索。
- 数据恢复：文档回收站、可对照预览的文档历史，以及自动保留多个版本的 Markdown 备份。
- 个人跨设备同步：通过 WebDAV 同步同一用户的数据，并处理离线修改与同步冲突。
- 图片与附件：选择文件、拖拽与粘贴截图，工作区本地存储，图片放大预览、附件另存为，并随 Markdown 导出和版本备份迁移。
- 网页剪藏：应用内 URL 剪藏，以及通过本机桥接接收浏览器扩展内容。
- 插件：隔离的 v2 动态插件与 Full Trust v3 系统插件，支持工作区事件、界面扩展、文档操作和持久化设置。
- 发布：electron-builder 跨平台打包、GitHub Releases 和应用内更新检查。

> “相关笔记”当前使用本地关键词匹配，不包含 Embedding、向量数据库或后台向量回填。

自定义模板保存在本机 SQLite，目前不随 Markdown 备份和 WebDAV 同步迁移；模板或快速记录生成的文档仍按普通文档备份、同步。入口和变量用法见 [模板与快速记录](docs/使用文档.md#模板与快速记录)。

已保存检索保存在本机 SQLite，目前不随 Markdown 备份和 WebDAV 同步迁移。用法见 [完整搜索](docs/使用文档.md#完整搜索)。

## 快速开始

要求 Node.js 22，以及能够编译或安装 `better-sqlite3` 的本机环境。

```bash
npm install
npm run dev
```

开发服务器只监听 `127.0.0.1`，由系统分配可用端口，实际地址会打印在终端；Electron 自动使用该地址。

### 本地验证

日常改动用 `npm run check`。它先对三个 TypeScript 配置执行增量检查，再运行本次改动的相关测试。首次运行会生成 `.tmp/typecheck/` 下的编译缓存。完整检查与增量检查都会按可用 CPU 和内存安排并发，最多同时运行三个项目。内存紧张时可用 `npm run typecheck:incremental -- --serial`。

连续编辑时，在一个终端运行 `npm run typecheck:watch`，另一个终端按需执行目标测试。监听模式会常驻三个 TypeScript 进程，首次完成后修改文件即可看到检查结果。用 Ctrl+C 停止监听。

| 场景 | 命令 |
|---|---|
| 快速验证一个测试文件 | `npm test -- tests/main-ai-service.test.ts` |
| 查看本轮选中哪些测试 | `npm run test:changed -- --list` |
| 只跑相关测试 | `npm run test:changed` |
| 工作区内有其他改动，只检查指定范围的测试 | `npm run check -- src/main/ai-service.ts tests/main-ai-service.test.ts` |
| 仅增量类型检查 | `npm run typecheck:incremental` |
| 本地功能验收，构建并运行指定用例 | `npm run test:e2e:fast -- e2e-tests/ai-provider-switch.spec.ts` |
| 全量类型检查和全部单元、集成测试 | `npm run typecheck && npm test` |

默认选测合并 Git 暂存、未暂存和未跟踪的变更，指定路径时以传入的仓库相对路径为准。新增、修改的测试文件直接执行。源码按导入、测试夹具和源码路径引用查找最近的测试。公共入口使用对应的基础测试，每个源码文件最多选 12 个相关文件。未命中时补跑冒烟测试。只有文档变更或没有变更时不会启动测试。

选测不能覆盖所有动态引用或跨模块行为。根据清单补充相关用例。Electron 测试独立运行。

`npm run build:fast` 使用 esbuild 在 `.tmp/electron-fast/` 生成本地应用，不覆盖 `out/`。它跳过类型检查、生产压缩和包体积校验。快速包的样式加载时机、代码分块和字体资源可能与正式包不同。涉及布局、懒加载、打包、性能或发布验收时请运行正式构建对应的测试。

```bash
npm run test:e2e -- e2e-tests/ai-timeout-cancellation.spec.ts
```

`npm run test:e2e` 会先构建正式应用，再运行 Electron Playwright 用例。已确认 `out/` 对应当前源码时，可用 `npm run test:e2e:built -- e2e-tests/ai-timeout-cancellation.spec.ts` 省去重复构建。

本地打包与发布预检：

```bash
npm run dist
npm run release:preflight
npm run release:verify-local
```

## 文档

- [文档索引](docs/README.md)
- [使用文档](docs/使用文档.md)
- [发版流程](docs/发版流程.md)
- [发布与签名说明](docs/发布与签名说明.md)
- [数据库工作台重构设计](docs/数据库工作台重构设计.md)

## 架构

```text
src/
  main/       Electron 主进程、SQLite、备份、插件、剪藏、更新与 IPC
  preload/    受限的 window.knowbook API
  renderer/   React 界面与领域状态
  shared/     跨进程类型、契约和纯函数
```

主要入口：

- `src/main/index.ts`：主进程启动、服务编排和 IPC。
- `src/main/database/store.ts`：SQLite 数据访问和领域操作。
- `src/shared/contracts.ts`：Renderer、Preload、Main 共用的 API 契约。
- `src/preload/index.ts`：向 Renderer 暴露最小 IPC API。
- `src/renderer/src/App.tsx`：Renderer 组合入口。

SQLite 是唯一事实源。默认数据库位于 Electron `app.getPath('userData')/storage/knowbook.db`；Markdown 快照位于同一 userData 目录下的 `backups/markdown`。应用内“总览”会显示实际路径。

## 数据与恢复

配置中心支持通用 WebDAV 跨设备同步：文档与目录、图片附件、数据库字段/记录/视图均可同步。支持手动同步、应用运行期间定时同步、条件写入防覆盖；文档独立改动自动合并，重叠改动可逐项选择或编辑，并预览合并结果，也可双份保留。密码由操作系统加密保存，AI 密钥和插件不上传。配置方法和边界见 [WebDAV 同步](docs/使用文档.md#webdav-跨设备同步)。

Markdown 备份是完整快照，不是增量同步。只有目录包含标准位置的 KnowBook manifest 时，恢复才会按快照语义删除缺失文档和独立 Database；普通 Markdown 或旧版备份只做非破坏性导入。

删除的文档进入回收站，不自动清空；文档菜单可查看修改前的历史检查点（连续编辑每 5 分钟最多一份，保留最近 100 份），恢复前另存当前版本。配置中心的“数据恢复”可浏览备份版本：最近 10 份，加上近 30 天每天一份（UTC）。每次备份恢复前均创建 SQLite 安全副本。Markdown 版本备份覆盖活动文档、附件和数据库；回收站与文档历史保存在 SQLite 中，完整迁移时需要保留数据库。

恢复前应：

1. 退出正在写入同一数据目录的其他 KnowBook 实例。
2. 复制 `knowbook.db`、`knowbook.db-wal` 和 `knowbook.db-shm`（若存在）。
3. 需要完整同步时，确认选择的是 KnowBook 生成的完整 Markdown 备份目录。
4. 导入普通 Markdown 后检查生成的路径和块结构。

详细操作见 [使用文档](docs/使用文档.md)。

## 插件边界

Plugin Platform v2 已作为一级运行平台接入：AI 助手可以在对话中检查 capability/标准模块目录、定义并验证不可变 revision，然后把精确 revision 直接激活为工作区插件。动态插件运行在独立 Electron utility process 内的 QuickJS/WASM realm；没有 Node.js、Electron、文件系统、网络、shell 或运行时 `npm install`，所有副作用必须走带权限、配额和审计的 host capability。

`activity-pulse-v2` 是 v2 内置参考插件。需要 Node、Electron、npm、宿主 React 或后台服务的扩展使用独立的 System Plugin v3 通道，见 [v3 开发指南](docs/system-plugin-v3-development.md)。仓库的 [Activity Pulse](plugins/activity-pulse/README.md) 已迁为 v3，可通过插件中心选择目录，确认精确 artifact 后重启启用。

应用还内置 v3 [主题切换插件](plugins/theme-switcher/README.md)，随应用提供并默认启用，无需单独安装。提供云白、暖纸、青苔、海湾、午夜、紫夜六款配色，在配置中心即时切换并保存，停用后恢复应用原有外观。

v1 插件系统已完全移除：不再扫描工作区或 userData 的旧 `plugins/` 目录，也不提供旧版安装、重载和 SDK。已有自定义 v1 插件需改写成 v3 后重新安装；旧文件和历史设置保留，不会自动执行或获得 Full Trust。架构决策见 [ADR-0008](docs/adr/0008-remove-v1-plugins.md)，使用说明见 [使用文档](docs/使用文档.md#插件开发)。

## 网页剪藏

应用内剪藏会主动抓取网页并阻止本地/私有网络目标；浏览器扩展则把当前页面内容提交给仅监听 `127.0.0.1` 的本机桥接服务。扩展安装与配置见 [web-clip-extension/README.md](web-clip-extension/README.md)。

## 发布

- 通用发版步骤：[发版流程](docs/发版流程.md)
- 证书和 GitHub Secrets：[发布与签名说明](docs/发布与签名说明.md)

正式 tag 必须使用 `v<package.json version>` 格式。发布前至少运行类型检查、测试和发布预检；涉及 Electron 壳、IPC、Renderer 主流程、插件、更新或打包配置时，还应运行 E2E。

## 当前已知边界

- 相关笔记检索为关键词匹配，不是向量检索。
- Database 的表格采用行虚拟化；看板和卡片采用分批渲染。极端数据规模下仍建议使用搜索与筛选缩小当前视图。
- v2 插件市场尚无公开的发现/安装界面，独立发布 SDK 也未开放；AI 生成插件会直接进入当前工作区，其授权仍绑定精确 revision。
- 自动化目前主要覆盖文档摘要。
- 带 manifest 的 Markdown 恢复采用快照语义，选择目录前必须先做数据库级备份。
