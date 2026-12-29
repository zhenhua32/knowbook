# KnowBook 插件开发工具

在仓库根目录使用已安装的项目依赖。开发命令不启动 Electron、不向工作区写入文件、不运行插件或安装脚本。预览使用仓库里的宿主 React 组件。

## 五分钟做一张 v2 卡片

```sh
npm run plugin:dev -- init v2 .tmp/focus demo.focus
npm run plugin:dev -- check .tmp/focus
npm run plugin:dev -- preview .tmp/focus
npm run plugin:dev -- watch .tmp/focus
```

- `init` 的最后一个参数是插件 ID，省略时使用目录名。已有目录不会被覆盖。
- `check` 输出 ID、版本、内容哈希、权限、视图位置、节点数量和动作名。失败返回非零退出码，适合放入提交前检查。
- `preview` 会给出一个可直接打开的本机 HTML 文件，位于 `.tmp/plugin-dev/`，不会混入插件包。预览支持浅色、深色系统外观。
- `watch` 输出随机的本机回环地址。手动在浏览器打开后，修改 `views.json` 中的「开始专注」并保存。界面自动刷新，权限或代码变化也会更新内容哈希。故意写错一个节点类型，页面会显示错误位置并保留上一份有效视图。修复后自动恢复。按 Ctrl+C 关闭服务。

### 视图与动作

`plugin.json` 声明精确标准模块和权限。`worker.js` 的 `activate({ views })` 接收 `views.json` 中的声明式数据。示例只申请 `ui.notify@1`，仅在安装后实际点击按钮时调用宿主。若添加图片，请保存为 `assets/cover.png`，在视图里填写 `asset: "cover.png"`。

开发侧可用 [类型与组件构造器](../src/shared/plugin-dev-sdk.ts) 生成可序列化的 ViewSpec。例如在仓库根目录的 TypeScript 生成脚本中编写

```ts
import { ui } from './src/shared/plugin-dev-sdk'

const layout = ui.layout(ui.slot('workspace.dashboard', 'today',
  ui.stack(ui.badge('阅读'), ui.text('今天读了什么？'), ui.button('提醒我', 'focus.start'))
))
console.log(JSON.stringify(layout, null, 2))
```

把输出作为 `views.json`。构造器属于开发工具，不能在 QuickJS 的 `worker.js` 中导入本地 TS 文件。可用插槽和全部节点见 [plugin-ui.ts](../src/shared/plugin-ui.ts)。

### 检查边界

检查会复用版本构建器、QuickJS 编译器、插槽和资源校验。静态面板预览要求 `views.json` 为带 `contributions` 数组的布局，面板只接受已发布的 UI 插槽。动态生成的内容、事件回调、iframe、跨进程交互及模型调用仍需在宿主中验证。预览不会执行入口或动作，组件样式与正式版可能有差异。

## 分享 v2 项目

```sh
npm run plugin:dev -- pack .tmp/focus .tmp/focus.kbplugin.json
```

目标文件不能已存在。检查通过后，工具会把清单、worker.js、视图和 assets 资源写入本地分享包。请先检查源码和资源中没有密钥或私密内容。分享包没有发布者签名，接收者需在插件中心核对来源、权限和代码后确认导入。打包不会安装、激活或发送插件。

## 创建 v3 编辑器工具

```sh
npm run plugin:dev -- init v3 .tmp/mark-focus demo.mark-focus
npm run plugin:dev -- check .tmp/mark-focus
npm run plugin:dev -- watch .tmp/mark-focus
```

生成的 `renderer.cjs` 通过 [v3 SDK](../src/shared/system-plugin-sdk.ts) 注册编辑器工具栏。在插件中心选择该目录，检查 ID、版本、SHA-256 和权限风险，确认完全信任并重启。Markdown 或富文本模式下，选中单个普通正文块中的一段文字，点击「标记重点」给选区加粗。光标没有选中文字时会插入「重点」。若选区已失效，应重新选择。操作支持撤销。示例中的 `@shared` 是仓库 TypeScript 路径映射，只用于类型提示。

开发工具只对 v3 做静态包检查和入口语法检查，显示安装内容的 SHA-256、入口列表和风险声明，不能预览任意 React 入口、判断依赖可用性或证明运行时安全。完整本机权限始终需要由用户确认。修改源码后重新核对安装内容并按提示重启。更多细节见 [系统插件开发指南](system-plugin-v3-development.md)。

## 排查常见问题

| 现象 | 检查方法 |
| --- | --- |
| `worker.js` 导入失败 | 仅使用 manifest 声明且宿主支持的标准模块。v2 不支持 Node 或 Electron 导入 |
| `contributions[n]` 提示错误 | 在 `views.json` 检查第 n+1 个条目的插槽、节点、资源和 ID |
| 控件在预览里不能点击 | 预览禁用真实交互。在宿主中检查对应 handler 与授权情况 |
| v3 摘要变化 | 包内任意文件变化都会影响安装内容哈希。不要把构建日志和预览输出放进插件目录 |
| 宿主激活失败 | 在插件中心查看真实版本、错误阶段与运行日志，必要时安全启动后排查 |
