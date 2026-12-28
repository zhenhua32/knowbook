# 使用 v3 插件编辑正文

从 `npm run plugin:dev -- init v3 .tmp/marker marker` 生成「标记重点」示例。在插件中心核对目录内容和 Full Trust 风险后安装，重启后选中普通正文里的一段文字，点击「标记重点」。在 Markdown 模式下检查加粗标记，在富文本模式下检查加粗效果，两种模式都可用宿主的撤销和重做功能。

## 接口与示例

类型定义见 [system-plugin-sdk.ts](../src/shared/system-plugin-sdk.ts) 中的 `FullTrustEditorApi`、`FullTrustEditorSelection`。Full Trust 组件在 `documents.editor.toolbar` 或 `documents.header.actions` 插槽中可通过 `props.editor` 使用这组接口。旧宿主可能没有提供该属性。

```js
module.exports = api => {
  api.registerSlotContribution({
    id: 'highlight-selection',
    slot: 'documents.editor.toolbar',
    component({ editor }) {
      return api.React.createElement('button', {
        type: 'button',
        disabled: !editor,
        onMouseDown: event => event.preventDefault(),
        onClick() {
          const selection = editor?.getSelection()
          if (!selection) {
            api.showNotification({ title: '请在正文段落中放置光标或选择文字。' })
            return
          }
          const markdown = selection.text ? '**' + selection.text + '**' : '重点'
          if (!editor.replaceSelection(selection, markdown)) {
            api.showNotification({ title: '无法替换，请重新选择后重试。' })
          }
        }
      }, '标记重点')
    }
  })
}
```

## 选区与写入

- `getSelection()` 返回不可变的 `{ documentId, blockId, mode, text }`。模式为 `markdown` 或 `rich-text`。Markdown 模式提供直接选中的源码，富文本模式提供选区序列化后的行内 Markdown。光标处的 `text` 为空字符串。
- 按钮按下时用 `preventDefault()` 保留编辑器焦点。只有文档正文中的单个普通文本块支持该接口。跨块或多行选区、代码、表格、同步块、嵌入数据库、中文输入法组词期间、未就绪或只读状态返回 `null`。
- `replaceSelection(selection, markdown)` 仅支持单行行内 Markdown。传入空字符串可删除已选内容。富文本模式由宿主解析行内标记，无法表示的内容可能被拒绝。Markdown 模式按源码插入。
- 传回同一组件最近一次获取的原始选区对象。重新获取选区会使上一个失效。对象不能复制、跨组件传递、序列化到主进程或重复提交。异步转换期间如有切换文档、编辑原文、光标移位或插件停用，原操作可能失效。返回 `false` 时请让用户重新选择，不要自动向最新光标重放。
- 返回 `true` 表示已提交到当前编辑草稿，沿用宿主的保存流程。用户可以撤销当前操作。此接口没有直接写入 SQLite，也不会把原文发送给 AI。

Full Trust 插件仍拥有完整本机权限。以上检查用于防止界面误操作，不提供安全沙箱。
