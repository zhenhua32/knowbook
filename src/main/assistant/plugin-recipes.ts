import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import semver from 'semver'
import type { PluginJsonValue, PluginRevisionPackage, PluginRevisionPackageInput } from '@shared/plugin-platform'
import { buildPluginRevisionPackage, canonicalJson } from '../plugin-platform/revision-package'
import { parsePluginRuntimeJson } from '../plugin-platform/runtime-json'

export const RECIPE_KINDS = ['writing-overview', 'note-template', 'reading-check'] as const
const recipeFields = ['kind', 'name', 'language', 'pluginId', 'previousRevisionId', 'buttonLabel', 'badgeTone']
const customRecipeError = 'This revision has custom code, settings or assets. Use plugins.preview_revision and make a minimal edit with plugins.define_revision, preserving unrelated changes.'

function text(value: PluginJsonValue | undefined, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\u0000-\u001f]/.test(value)) {
    throw new Error(`Provide a nonempty ${field} of at most 80 characters.`)
  }
  return value.trim()
}

function number(value: PluginJsonValue, max: number, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`${field} must be an integer from 1 to ${max}.`)
  }
  return value
}

/** Read a single legacy JSON wrapper only for known recipe configurations.
 * Other plugins may intentionally use text views. Never rewrite stored packages. */
export function decodeRecipeViews(raw: unknown): Record<string, PluginJsonValue> | undefined {
  if (typeof raw !== 'string' || !raw.trimStart().startsWith('{')) return
  let parsed: PluginJsonValue
  try {
    parsed = parsePluginRuntimeJson(raw, 'Recipe settings')
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
      !RECIPE_KINDS.some(kind => kind === parsed.recipe)) return
  const { recipe, ...fields } = parsed
  // Use the same field and range checks as normal recipe creation. Keep
  // extra layout fields so a custom revision cannot become a plain recipe.
  renderRecipe({ ...fields, kind: recipe }, 'validation', '1.0.0')
  return parsed
}

/** Return the effective settings only when the whole installed recipe can be regenerated safely. */
export function readEditableRecipe(previous: PluginRevisionPackage): Record<string, PluginJsonValue> | null {
  try {
    const old = decodeRecipeViews(previous.views) ?? previous.views
    if (!old || typeof old !== 'object' || Array.isArray(old) || Object.keys(previous.assets).length ||
        !RECIPE_KINDS.some(kind => kind === old.recipe)) return null
    return { ...verifiedRecipeSettings(previous, old), name: previous.manifest.name }
  } catch {
    // Invalid or custom data must never enable the recipe shortcut.
    return null
  }
}

/** Only host-owned code is emitted. All model-controlled labels are data, never expressions. */
export function buildPluginRecipe(
  input: Record<string, PluginJsonValue>,
  previous?: PluginRevisionPackage
): PluginRevisionPackageInput {
  const { kind } = input
  if (kind !== 'writing-overview' && kind !== 'note-template' && kind !== 'reading-check') {
    throw new Error('Choose a supported kind: ' + RECIPE_KINDS.join(', '))
  }
  const option = kind === 'writing-overview' ? 'days' : kind === 'note-template' ? 'headings' : 'wordsPerMinute'
  const extra = Object.keys(input).filter(key => key !== option && !recipeFields.includes(key))
  if (extra.length) throw new Error(`Unexpected recipe fields: ${extra.join(', ')}. For custom behavior use plugins.define_revision.`)
  let settings = input
  if (previous) {
    if (previous.manifest.id !== input.pluginId || previous.revisionId !== input.previousRevisionId) {
      throw new Error('Recipe revision changed. Inspect the current version again.')
    }
    const inherited = readEditableRecipe(previous)
    if (inherited?.kind !== kind) throw new Error(customRecipeError)
    settings = { ...inherited, ...input }
  } else if (input.pluginId !== undefined || input.previousRevisionId !== undefined) {
    throw new Error('For a new recipe omit pluginId and previousRevisionId. For edits supply both.')
  }
  const id = previous?.manifest.id ?? 'recipe-' + randomUUID()
  const version = previous ? semver.inc(previous.manifest.version, 'patch') : '1.0.0'
  if (!version) throw new Error('Invalid previous version.')
  return renderRecipe(settings, id, version)
}

// A recipe tag can survive an arbitrary source edit. Rebuild the previous
// package before regenerating anything, including on an imported copy.
function verifiedRecipeSettings(previous: PluginRevisionPackage, views: Record<string, PluginJsonValue>) {
  const { recipe, ...fields } = views
  const settings: Record<string, PluginJsonValue> = { ...fields, kind: recipe }
  const { id, version, name } = previous.manifest
  const original = buildPluginRevisionPackage(renderRecipe(settings, id, version)).package
  // Import rewrites the copy's manifest name without touching the worker.
  const manifest = id.startsWith('shared.') ? { ...original.manifest, name } : original.manifest
  if (!isDeepStrictEqual(manifest, previous.manifest) || canonicalJson(original.views) !== canonicalJson(views)) {
    throw new Error(customRecipeError)
  }
  if (original.workerSource === previous.workerSource) return settings

  // Older customizations changed just the serialized button label. Accept
  // that single literal only if the entire regenerated worker then matches.
  if (recipe !== 'reading-check' && fields.buttonLabel === undefined) {
    const literal = /"type":"button","label":("(?:[^"\\]|\\.)*")/.exec(previous.workerSource)?.[1]
    if (literal) {
      const withLabel = { ...settings, buttonLabel: JSON.parse(literal) as PluginJsonValue }
      const rebuilt = buildPluginRevisionPackage(renderRecipe(withLabel, id, version)).package
      if (rebuilt.workerSource === previous.workerSource) return withLabel
    }
  }
  throw new Error(customRecipeError)
}

function renderRecipe(input: Record<string, PluginJsonValue>, id: string, version: string): PluginRevisionPackageInput {
  const { kind, language } = input
  if (language !== undefined && language !== 'zh-CN' && language !== 'en-US') throw new Error('Unsupported recipe language.')
  const zh = language !== 'en-US'
  const name = text(input.name, 'name')
  const permissions = []
  const data: Record<string, PluginJsonValue> = { recipe: kind, name, language: zh ? 'zh-CN' : 'en-US' }
  let description: string, label: string, action: string
  if (kind === 'writing-overview') {
    data.days = number(input.days ?? 7, 365, 'days')
    description = zh ? `近 ${data.days} 天新建或编辑的笔记，以及全库缺少摘要的数量。只读取统计值。`
      : `New and edited notes over ${data.days} days, plus missing summaries across the workspace. Counts only.`
    label = zh ? '查看写作统计' : 'Show writing statistics'
    permissions.push({ capability: 'documents.statistics', version: 1, reason: description })
    action = `const stats = await callCapability({ capability: 'documents.statistics', version: 1, input: { days: config.days } });
      const message = config.language === 'zh-CN'
        ? '近 ' + config.days + ' 天新建 ' + stats.created + ' 篇，修改旧笔记 ' + stats.edited + ' 篇。全库 ' + stats.total + ' 篇，其中 ' + stats.missing + ' 篇没有摘要。'
        : config.days + ' days: ' + stats.created + ' new, ' + stats.edited + ' existing notes edited. ' + stats.missing + ' of ' + stats.total + ' notes have no summary.';`
  } else if (kind === 'note-template') {
    if (!Array.isArray(input.headings) || !input.headings.length || input.headings.length > 12) {
      throw new Error('Provide 1–12 section headings as a string array.')
    }
    data.headings = input.headings.map(item => text(item, 'heading'))
    description = zh ? '点击后新建一篇顶层笔记，包含 ' + data.headings.join('、') : 'Create a top-level note with ' + data.headings.join(', ')
    label = zh ? '按模板新建' : 'Create note'
    permissions.push({ capability: 'documents.create', version: 1, reason: zh ? '仅在点击后创建新笔记。' : 'Create a note when clicked.' })
    action = `const blocks = [];
      for (const heading of config.headings) {
        blocks.push({ type: 'heading-2', content: heading, depth: 0, checked: false }, { type: 'text', content: '', depth: 0, checked: false });
      }
      const note = await callCapability({ capability: 'documents.create', version: 1, input: { title: config.name, blocks } });
      const message = (config.language === 'zh-CN' ? '已在文档树顶层创建 ' : 'Created a top-level note: ') + note.title;`
  } else {
    data.wordsPerMinute = number(input.wordsPerMinute ?? 300, 2000, 'wordsPerMinute')
    description = zh ? '按每分钟 ' + data.wordsPerMinute + ' 字词估算阅读时长和未完成待办。仅读取当前文档。'
      : 'Estimate reading time at ' + data.wordsPerMinute + ' words per minute and count open tasks in the current note.'
    label = name
    permissions.push({ capability: 'documents.read', version: 1, reason: description })
    action = `const note = await callCapability({ capability: 'documents.read', version: 1, input: { documentId: input.documentId } });
      let words = 0, tasks = 0;
      for (const b of note.blocks) {
        if ((b.type === 'todo' || b.type === 'numbered-todo') && !b.checked) tasks++;
        if (['text','paragraph','quote','todo','numbered-todo','bulleted-list','numbered-list'].includes(b.type) || b.type.startsWith('heading-')) {
          words += (b.content.match(/[\\u3400-\\u9fff]|[a-z0-9]+/gi) || []).length;
        }
      }
      const minutes = Math.ceil(words / config.wordsPerMinute);
      const message = config.language === 'zh-CN' ? '约 ' + minutes + ' 分钟 · ' + tasks + ' 项待办未完成' : 'About ' + minutes + ' min · ' + tasks + ' open tasks';`
  }
  const documentAction = kind === 'reading-check'
  const { badgeTone } = input
  if (badgeTone !== undefined && (documentAction ||
    (badgeTone !== 'default' && badgeTone !== 'info' && badgeTone !== 'success' && badgeTone !== 'warning'))) {
    throw new Error('Unsupported dashboard badge color.')
  }
  const badge = badgeTone && badgeTone !== 'default' ? { tone: badgeTone } : {}
  if (input.buttonLabel !== undefined) {
    if (documentAction) throw new Error('Reading checks use the plugin name as their action label.')
    label = text(input.buttonLabel, 'buttonLabel')
  }
  if (!documentAction) permissions.push({ capability: 'ui.notify', version: 1, reason: zh ? '在应用内展示操作结果。' : 'Show results in the app.' })
  const handler = 'recipe.run'
  const contribution = documentAction
    ? { descriptor: { slot: 'document.action', id: 'check' }, value: { label, description, handlerId: handler } }
    : { descriptor: { slot: 'workspace.dashboard', id: 'card' }, value: { kind: 'view', view: { version: 1, root: {
      type: 'stack', gap: 8, children: [
        { type: 'badge', label: name, ...badge }, { type: 'text', text: description, tone: 'muted' },
        { type: 'button', label, variant: 'primary', action: { handler } }
      ]
    } } } }
  return {
    manifest: { schemaVersion: 2, apiVersion: '2', worker: 'worker.js', version, id, name, description,
      permissions, standardModules: [{ id: '@knowbook/std/plugin', version: '1.0.0' }] },
    views: {
      ...data,
      ...(input.buttonLabel === undefined ? {} : { buttonLabel: label }),
      ...(badge.tone ? { badgeTone: badge.tone } : {})
    },
    workerSource: `import { definePlugin, callCapability } from '@knowbook/std/plugin';
const config = ${JSON.stringify(data)};
export default definePlugin({
  activate() { return { contributions: [${JSON.stringify(contribution)}] }; },
  handlers: {
    async 'recipe.run'(input) {
      ${action}
      ${documentAction ? 'return { message, refreshDocument: false };' :
        "await callCapability({ capability: 'ui.notify', version: 1, input: { title: config.name, message, level: 'info' } }); return null;"}
    }
  }
});`
  }
}
