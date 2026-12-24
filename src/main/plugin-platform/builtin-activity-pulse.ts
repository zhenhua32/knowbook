import type { PluginRevisionPackageInput } from '@shared/plugin-platform'

export const ACTIVITY_PULSE_V2_ID = 'activity-pulse-v2'

export const ACTIVITY_PULSE_V2_PACKAGE: PluginRevisionPackageInput = {
  manifest: {
    schemaVersion: 2,
    id: ACTIVITY_PULSE_V2_ID,
    name: 'Activity Pulse v2',
    version: '1.1.0',
    apiVersion: '2',
    worker: 'worker.js',
    description: '在总览查看近七天的写作天数、新建和保存次数，支持从首段提取摘要。',
    author: 'KnowBook',
    stateSchemaVersion: 1,
    permissions: [
      { capability: 'documents.read', version: 1, reason: '读取所选文档的首段预览。' },
      { capability: 'documents.update', version: 1, reason: '在用户点击后更新摘要。' },
      { capability: 'plugin.storage.read', version: 1, reason: '读取此插件保存的每日写作计数。' },
      { capability: 'plugin.storage.write', version: 1, reason: '记录近期文档新建和保存次数。' },
      { capability: 'ui.notify', version: 1, reason: '显示近七天写作统计。' }
    ],
    standardModules: [{ id: '@knowbook/std/plugin', version: '1.0.0' }]
  },
  workerSource: `import { callCapability, definePlugin } from '@knowbook/std/plugin';

const key = 'latest-document-activity';
const day = 86400000;
async function readWeek(today) {
  const stored = await callCapability({ capability: 'plugin.storage.read', version: 1, input: { key } });
  const days = stored && stored.value && stored.value.days;
  return Array.isArray(days) ? days.filter(item => item.date > today - 7 && item.date <= today) : [];
}

export default definePlugin({
  activate() {
    return {
      contributions: [
        {
          descriptor: { slot: 'workspace.dashboard', id: 'activity-pulse-view', order: 20 },
          value: {
            kind: 'view',
            view: {
              version: 1,
              root: {
                type: 'stack',
                gap: 6,
                children: [
                  { type: 'badge', label: '写作足迹', tone: 'success' },
                  { type: 'text', text: '按 UTC 日期汇总插件启用期间的活动，保存次数包含自动保存。', tone: 'muted' },
                  { type: 'button', label: '查看近七天统计', action: { handler: 'workspace.show-week' } }
                ]
              }
            }
          }
        },
        {
          descriptor: { slot: 'document.action', id: 'summary-from-first-block', order: 20 },
          value: {
            label: '提取首段摘要',
            description: '用首个非空内容块的前 80 个可见字符替换摘要。',
            handlerId: 'document.summary-from-first-block'
          }
        },
        {
          descriptor: { slot: 'workspace.event', id: 'remember-document-activity' },
          value: {
            types: ['document.created', 'document.updated'],
            handlerId: 'workspace.remember-activity',
            includeSelf: false
          }
        }
      ]
    };
  },
  handlers: {
    async 'workspace.show-week'() {
      const days = await readWeek(Math.floor(Date.now() / day));
      const created = days.reduce((sum, item) => sum + item.created, 0);
      const saved = days.reduce((sum, item) => sum + item.saved, 0);
      await callCapability({
        capability: 'ui.notify', version: 1,
        input: { level: 'info', title: '近七天写作足迹',
          message: days.length ? '写作 ' + days.length + ' 天 · 新建 ' + created + ' 篇 · 保存 ' + saved + ' 次'
            : '还没有写作记录。新建或保存笔记后，再来查看统计。' }
      });
      return null;
    },
    async 'workspace.remember-activity'(input) {
      const event = input && input.event ? input.event : {};
      const time = Date.parse(event.createdAt);
      if (!Number.isFinite(time) || !['document.created', 'document.updated'].includes(event.type)) return null;
      const date = Math.floor(time / day);
      const today = Math.floor(Date.now() / day);
      if (date <= today - 7 || date > today) return null;
      const days = await readWeek(today);
      let entry = days.find(item => item.date === date);
      if (!entry) {
        entry = { date, created: 0, saved: 0 };
        days.push(entry);
      }
      if (event.type === 'document.created') entry.created++;
      else entry.saved++;
      await callCapability({
        capability: 'plugin.storage.write', version: 1,
        input: { key, schemaVersion: 1, value: { days } }
      });
      return null;
    },
    async 'document.summary-from-first-block'(input) {
      const { firstBlockPreview: summary } = await callCapability({
        capability: 'documents.read',
        version: 1,
        input: { documentId: input.documentId, firstBlockPreviewLength: 80 }
      });
      if (!summary) {
        return { message: '文档没有非空内容，已保留原摘要。', refreshDocument: false };
      }
      await callCapability({
        capability: 'documents.update',
        version: 1,
        input: { documentId: input.documentId, summary }
      });
      return { message: '已从首段更新摘要。', refreshDocument: true };
    }
  }
});
`
}
