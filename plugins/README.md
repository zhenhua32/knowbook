# KnowBook 插件示例

第一次体验可按「记录 → 检查 → 复习」走一遍。三个示例都在本机运行，不调用 AI 或网络服务。

## 试用流程

1. **记录**。打开「总览 → 每日笔记」，选「晚间复盘」，点击「创建今日笔记」。写一小段今天的收获。返回总览再次打开，会回到同一篇笔记。
2. **检查**。在文档中连续写两段相同的长句，点击「文档体检」。按提示检查重复段落和摘要，修改后点「重新检查」。体检结果只读。
3. **复习**。给一篇笔记起个问题式标题，例如「为什么隔几天再回忆一次？」，将答案写进摘要。点击「加入复习」，回到总览，先回想再点「查看答案」。选择明天、3 天或 7 天后继续。随时可以打开原文或在文档页移出复习。

## 进阶示例

[知识星图](research-atlas/README.md)（`research-atlas` 1.0.0）把跨文档检索、交互式关系图、最短路径、证据集、AI 归纳和生成带引文的简报放在同一个研究工作台中。从总览或文档页打开，也可按 Ctrl + Shift + G。索引运行在独立工作线程，不需要额外服务。离线模式即可完成从搜索到创建简报的整个流程。

## 可独立安装的插件

在「插件中心 → 安装 Full Trust」选择表中的单个插件目录或对应 ZIP。核对 ID、版本、文件和 SHA-256，确认完整本机访问风险并输入插件 ID。可以逐个确认后重启一次。Full Trust 插件拥有完整本机权限，请只安装可信来源的包。

| 插件 | ID 与版本 | 适合参考的实现 |
| --- | --- | --- |
| [每日笔记](daily-notes/README.md) | `daily-notes` 1.0.0 | 总览卡片、按本地日期与标题查重、创建后直接打开 |
| [文档体检](note-checkup/README.md) | `note-checkup` 1.0.0 | 文档操作、按块只读检查、分词与待办统计 |
| [间隔复习](review-cards/README.md) | `review-cards` 1.0.0 | 跨页面交互、复习队列、在插件数据目录中原子替换计划文件 |
| [Activity Pulse v3](activity-pulse/README.md) | `activity-pulse` 1.1.0 | 最近活动、摘要前缀和 20–240 个可见字符的长度设置 |
| [知识星图](research-atlas/README.md) | `research-atlas` 1.0.0 | 增量索引、图遍历、快捷键、证据版本校验与可取消的 AI 工作流 |

安装新版 Activity Pulse 时，插件 ID 保持不变，原有摘要前缀继续生效。未设置长度时默认 80 个可见字符。只有主动执行摘要操作才会替换文档摘要。

## 随应用发布的插件

| 插件 | 入口 | 1.1.0 的变化 |
| --- | --- | --- |
| [主题切换](theme-switcher/README.md) | 配置中心 → 外观 | 跟随系统外观，可为浅色和深色指定不同配色 |
| [文档翻译](document-translator/README.md) | 文档右上角 → … | 7 种目标语言，分别支持译文副本和双语对照 |
| [Activity Pulse v2](../src/main/plugin-platform/builtin-activity-pulse.ts) | 总览 → 写作足迹 | 按 UTC 日期统计近七天的新建和保存事件，包含自动保存 |

内置插件通过更新应用升级。v2 的写作足迹只记录每日计数，v3 的最近活动和自定义摘要是独立功能，二者可以共存。文档翻译需要先启用 AI，选语言时不会发送文档。

## 开发与验证

各目录中的 `plugin.json` 描述入口和权限风险，`main.cjs` 通过宿主服务访问数据，`renderer.cjs` 使用宿主 React 注册界面。总览的 `workspace.dashboard` 插槽提供可选的 `openDocument(id)`，返回是否成功打开。旧宿主可通过带文档动作的通知跳转。更多细节见 [v3 开发指南](../docs/system-plugin-v3-development.md)。

```sh
npm run typecheck:system-plugin-examples
npm test -- tests/main-system-plugin-examples.test.ts
```

修改已安装的外部插件后，重新选择目录或 ZIP，核对新版本内容并确认安装。修改内置插件后需要重新构建和启动应用。
