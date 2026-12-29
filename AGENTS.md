# KnowBook — Agent Quick Reference

# 首要原则, 用中文

## Project Overview
- **Type**: Electron desktop app (local-first, single-user knowledge management)
- **产品范围**：专注本地单人编辑；同步仅指同一用户的跨设备数据同步。多人协作、团队工作区、成员权限及协作评论／建议审阅不属于产品目标，不得加入实施计划、待办或完成度统计。同步块是同一用户工作区中的正文复用。个人同步及离线冲突处理使用同机两个独立应用配置进行 WebDAV 端到端验收。实体双设备及虚拟机验证移出验收范围和完成度统计。
- **Stack**: TypeScript, React, SQLite (`better-sqlite3`), Vite, Electron
- **Entry**: `src/main/index.ts` (main process), `src/renderer/src/main.tsx` (renderer)
- **Shared types & contracts**: `src/shared/contracts.ts`
- **Build tool**: `electron-vite` (see `electron.vite.config.ts`)

## Developer Commands (package.json)
- `npm run dev` — Start dev server + Electron in development
- `npm run build` — Type-check then build for production
- `npm run preview` — Preview production build
- `npm run check` — 日常验证，三个配置的增量类型检查和按变更选测
- `npm run typecheck:watch` — 连续编辑时监听三个 TypeScript 项目，配合目标测试使用
- `npm run test:e2e:fast -- e2e-tests/ai-provider-switch.spec.ts` — 本地功能验收，单独构建到 `.tmp/electron-fast/`，不改写正式包
- `npm run test:changed` — 仅运行与当前变更相关的单元和集成测试
- `npm test` — 显式全量测试，供 CI 和发布等完整验收使用
- `npm run typecheck` — 对三个配置运行完整的 `tsc --noEmit`
- `npm run postinstall` — Rebuild `better-sqlite3` native module

## Test / Verification
- 涉及 AI 创建、修改、分享后定制插件或相关助手工具链的改动，必须用真实模型复测受影响流程。默认在隔离工作区使用用户指定或本机已配置的模型，核对实际工具调用、版本变更和运行结果。记录模型名、耗时和未触发的分支，脚本模型仅作补充。不得将密钥、用户笔记或私人会话写入测试夹具和报告。
- Unit/integration tests: `tests/` (Node-style `node:test` in main process)
- E2E tests: `e2e-tests/` (Playwright Electron; `npm run test:e2e` builds the app first)
- 本地迭代先用 `npm test -- tests/main-ai-service.test.ts` 这类明确的文件路径运行目标用例。一般代码改动完成后用 `npm run check`，无需再跑全量。只有说明文档变化时检查文档即可。
- 需要缩小到本次任务时，用 `npm run check -- src/main/ai-service.ts tests/main-ai-service.test.ts` 明确列出本次修改的文件。尤其在工作区还有其他任务改动时，避免反复验证不相干的文件。
- 用 `npm run test:changed -- --list` 预览选测。自动选择基于字面引用和公共入口映射。检查抽样、未命中和 E2E 提示，按改动补充必要的领域用例。选测结果只代表实际运行的范围。
- 用户要求、发版或需要完整跨域验收时使用 `npm run typecheck && npm test`。CI 保留全量分片。全量出现与当前任务无关的失败时如实记录，不默认重复整套测试。
- 测试不得弹出原生窗口或抢占用户前台应用的焦点。Electron E2E 使用 `e2e-tests/helpers/electron.ts` 的默认后台模式（`KNOWBOOK_E2E_BACKGROUND=1` + 独立用户数据目录）；原生文件选择、确认弹窗和外部应用操作须使用测试夹具，不得自行移除后台限制。
- 查看 GitHub CI 状态及日志时，优先用已登录的 GitHub CLI。用 `gh run list --commit <完整提交 SHA>` 定位本次运行，用 `gh run view <运行 ID> --log-failed` 读取失败日志，用 `gh run watch <运行 ID> --exit-status` 等待结束。若 `gh` 未加入 `PATH`，先查找本机已有的安装或便携版，使用其绝对路径。禁止使用匿名 GitHub API 查询 CI 状态或日志。

## Test Artifact Cleanup
- 本地测试、构建和 CI 排查生成的日志、下载的临时压缩包，优先放在 `.tmp/<任务名>/` 或 `test-results/<任务名>/`，避免散落在项目根目录。
- 每轮验证结束并读取结果后，清理本次任务已不再需要的普通 `.log`、轮转日志及临时 `.ci*.zip`；任务完成、最终回复前再检查一次，包含项目根目录中的遗留文件。仅清理能确认由本次任务生成或下载的临时文件，不全盘删除其他任务的产物。
- 测试失败时先保留排查所需日志；问题解决后再清理。任务结束时仍需保留的诊断文件，应在最终回复中说明路径和保留原因；用户要求保留的文件继续保留。
- 删除前确认目标路径位于项目内，不跟随符号链接或目录联接到项目外。保留受 Git 跟踪的文件、测试夹具、依赖目录、用户数据和正式发布包；不能仅凭 `.log` 或 `.zip` 扩展名批量删除。
- `LevelDB`、`IndexedDB`、`Local Storage`、`Session Storage` 中的日志（如 `000003.log`）属于数据存储文件，不能当作普通文本日志清理。
- 清理在相关进程退出、结果读取及必要的证据归档或 CI artifact 上传完成后执行；由任务收尾流程负责，不接入通用 `posttest` / `posttest:e2e` 自动删除钩子，以免提前删除诊断证据，也能覆盖测试命令外生成的日志和下载包。

## Architecture (three process boundaries)
- **Main** (`src/main/`): Electron main process, SQLite store (`database/store.ts`), backup service, plugin host, IPC handlers. Owns the database file.
- **Preload** (`src/preload/index.ts`): Exposes a safe `window.knowbook` API to renderer (typed in `contracts.ts`).
- **Renderer** (`src/renderer/src/`): React UI, calls `window.knowbook.*` IPC methods for all persistence/AI/plugin operations.
- **Shared** (`src/shared/`): Contracts, types, and small utilities used by both main and renderer.

## Core Module Responsibilities
- `src/main/database/store.ts` — SQLite schema, document/tree operations, database entities, related-note search candidates, workspace events.
- `src/main/backup/exporter.ts` — Markdown export/backup of all documents.
- `src/main/plugin-platform/` — Isolated Plugin Platform v2: immutable revisions, capability broker, QuickJS runtime, activation and UI contributions.
- `src/main/system-plugin/` + `src/shared/system-plugin-sdk.ts` — Full Trust System Plugin v3: Main/Renderer/service lifecycle, installation, dependencies and recovery.
- `src/main/event-bus.ts` — Internal workspace event bus; plugins and features subscribe to document/AI/plugin events.
- `src/renderer/src/App.tsx` + `components/` — React UI; state is primarily fetched via `window.knowbook.*` IPC calls.
- `src/shared/contracts.ts` — All IPC method signatures and data types. If you change an API shape, update here and both sides.

## Important Conventions & Quirks
- **Database file location**: `app.getPath('userData')/storage/knowbook.db` (created by main). Tests create isolated temp DBs.
- **AI & related notes**: Optional OpenAI-compatible endpoints. Related-note retrieval uses local keyword matching over document title, summary, and block content. Auto-summary runs via an event-bus subscriber on document update when AI is enabled.
- **Plugins**: Only v2 and v3 are supported; the v1 host, SDK, directory scanner and management IPC have been removed. `plugins/activity-pulse/` is a v3 source package installed through the plugin center with exact artifact confirmation and restart. v2 revisions live in `userData/storage/plugin-revisions-v2`; v3 artifacts/runtime/data/logs live in `userData/system-plugins/`. Old `userData/plugins/` directories are never scanned or executed.
- **Document tree**: Hierarchical by `parentId`. Path is materialized (e.g., `Home/Product/Specs`). Renaming/moving rewrites descendant paths automatically. Path normalization uses title; siblings get `Untitled`, `Untitled 1`, ... on conflict.
- **Block references & linking**: Stored as `blockId` references. When a document title changes, link labels are updated; outgoing/incoming links are computed via markdown link parsing.
- **Database columns**: Types include `text`/`select`/`multi-select`/`checkbox`/`date`. Select/multi-select validation and option pruning occur when options change (invalid values become undefined).
- **i18n**: Some strings are localized (see `src/renderer/src/i18n.ts`). Expect Chinese UI strings in production.

## Environment & Paths
- Dev renderer URL: `process.env.ELECTRON_RENDERER_URL` (Vite dev server), else loads `renderer/index.html`.
- Preload script in prod build: `../preload/index.cjs` (CommonJS is required by Electron's sandboxed preload loader).
- Tests run with `ELECTRON_RUN_AS_NODE=1` and `tsx` register.

## Working with AI Features (non-breaking guidance)
- All AI operations go through `window.knowbook.*` IPC methods and require `aiConfig.enabled` + API key.
- To add new AI automation: (1) add IPC handler in main, (2) define event subscription (event-bus) if it should run automatically, (3) update contracts types, (4) optionally add UI toggle in renderer settings.
- Related-note retrieval is computed on demand from SQLite-backed document candidates. AI config changes do not trigger any background embedding sync or vector backfill.

## Plugin Development Notes
- v2 packages declare `schemaVersion: 2`, `worker: "worker.js"`, permissions and exact standard modules; all host operations pass through the capability broker.
- v3 packages declare `schemaVersion: 3`, `trust: "full"`, `fullAccess: true` and explicit `entries.main/renderer/service`. They may use full Node/Electron capabilities after user confirmation of the exact artifact. Do not add a v1 compatibility loader or silently promote old plugins to Full Trust.
- `theme-switcher` and `document-translator` are app-bundled v3 plugins, embedded by `src/main/system-plugin/builtin-catalog.ts` and enabled on first boot. The host catalog reserves their IDs; updates preserve opt-out and safe-mode state. External packages cannot declare themselves built-in or overwrite catalog IDs. The translator uses the host AI configuration and only sends content after the user starts a translation.
- To add v3 APIs, extend `system-plugin/knowbook-services.ts`, the type-only `system-plugin-sdk.ts` exports, and IPC contracts where needed. Renderer contributions use the shared slot registry. Run `npm run typecheck:system-plugin-examples` when changing SDK types or source examples.

## Common Gotchas
- `better-sqlite3` is native — after `npm install`, `postinstall` rebuilds it. CI/test environments must provide build tools or skip native modules.
- Always run `npm run typecheck` before committing — strict TypeScript with path mappings (`@renderer`, `@shared`).
- IPC payloads must match `contracts.ts` exactly — mismatches cause runtime type errors in renderer.
- E2E 通过 `e2e-tests/helpers/electron.ts` 启动。日常功能回归用 `npm run test:e2e:fast -- <用例路径>`，仍应单独验证类型。快速包的样式加载、分块和字体资源与正式包可能不同。涉及布局、懒加载、打包、性能或发布验收时用 `npm run test:e2e -- <用例路径>`。已确认 `out/` 对应当前源码时用 `npm run test:e2e:built -- <用例路径>` 复用正式构建。

## Adding Tests
- Main-process tests: use `node:test` + temp DB factory (`withStore` pattern from existing tests).
- Renderer tests: existing coverage mixes SSR rendering tests and source-level behavior/structure assertions; see `tests/renderer-*.test.ts(x)`.
- E2E: add `.spec.ts` in `e2e-tests/` and update `playwright.config.ts` if needed.

## References (kept intentionally minimal)
- Type definitions: `src/shared/contracts.ts`
- Main entry: `src/main/index.ts`
- Store (SQLite): `src/main/database/store.ts`
- Plugin systems: `src/main/plugin-platform/platform-service.ts`, `src/main/system-plugin/manager.ts`, `src/shared/system-plugin-sdk.ts`
- UI root: `src/renderer/src/App.tsx`
- Event bus: `src/main/event-bus.ts`
