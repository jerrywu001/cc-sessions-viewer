<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch, defineAsyncComponent } from 'vue'
import type { DirectiveBinding } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import type { Agent, Msg, SessionMeta, Block, ChatQuestionRequest, PiTreeNode } from '../types'
import { agentLabel, isPiFamily, sessionCanDelete, sessionCanManageFile, sessionHistoryOnly } from '../agentMeta'
import { renderText, renderTextUncached, displaySessionId, formatTime, formatElapsedSeconds, historicalMessageExecutionMs, isCaveatOnlyMsg, isAskUserQuestionInstructionOnlyMsg, parseSystemEvent, cleanMetaText, metaKindIsPre, parseMetaFields, parseTeammateMessage, parseFileRef } from '../format'
import type { MetaField } from '../format'
import { prettifyAndHighlightJson } from '../jsonHighlight'
import { renderAllMermaid, resetMermaidForTheme } from '../mermaid'
import { renderAllMath } from '../mathRender'
import { highlightAllCodeBlocks, rehighlightAllCodeBlocks } from '../shikiHighlight'
import { decorateCodeBlocks } from '../codeCopy'
import { shouldVirtualize as shouldVirtualizeMessages } from '../renderLimits'
import { theme, showToolCalls, showThinking, showChatRail, chatRailCount } from '../settings'
import { t } from '../i18n'
import ToolResult from '../components/ToolResult.vue'
import CollapsibleBox from '../components/CollapsibleBox.vue'
import ContextWindowCard from '../components/ContextWindowCard.vue'
import { parseContextUsage, type ContextUsage } from '../contextUsage'
// 图片灯箱只在点开预览时用 —— 懒加载，不进首屏（vue-easy-lightbox 不算大但能省一点）。
const VueEasyLightbox = defineAsyncComponent(() => import('vue-easy-lightbox'))
import { highlightDiff, looksLikeDiff } from '../diffHighlight'
import { renderCodexApplyPatchHtml, renderCodexFileChangeHtml, renderPiFileChangeHtml } from '../codexApplyPatch'
import { codexPluginLinkForUri, renderCodexPluginLinkHtml, renderCodexPluginMentionHtmlText } from '../codexPluginMentions'
import { isFileChangeResult, isFileMutatingToolName, shouldAttachToolResult, shouldPreferToolResult } from '../toolResultRouting'
import {
  search,
  searchCount,
  searchIndex,
  searchScope,
  setSearchNavigator,
  toolsCollapsed,
} from '../chatToolbar'
import {
  IconArrowLeft,
  IconList,
  IconRefresh,
  IconTrash,
  IconRestore,
  IconPlay,
  IconFolder,
  IconArrowUp,
  IconArrowDown,
  IconChevronRight,
  IconAtom,
  IconTerminal,
  IconInfo,
  IconBell,
  IconPencil,
  IconCopy,
  IconCheck,
  IconDownload,
  IconMore,
  IconMarkdown,
  IconHtml,
  IconJson,
  IconChart,
  IconFold,
  IconUnfold,
  IconLocate,
  IconEyeOff,
  IconEye,
  IconWrench,
  IconChat,
  IconReader,
  IconStop,
  IconImageOff,
  fileIconFor,
  agentIcons,
} from '../components/icons'
import ChatComposer from '../components/ChatComposer.vue'
import ChatPermissionPrompt from '../components/ChatPermissionPrompt.vue'
import ChatQuestionPrompt from '../components/ChatQuestionPrompt.vue'
import {
  now as chatNow,
  interruptChat,
  respondPermission,
  respondQuestion,
  type ChatSession,
} from '../chatSessions'
import type { PermissionChoice } from '../chatPermission'
import type { QuestionSelection } from '../chatQuestion'
import { parseQuestionRequest } from '../chatQuestion'
import { openPathExternal, agentChatSlashCommands } from '../api'
import { convertFileSrc } from '@tauri-apps/api/core'
import { showTooltipFor, hideTooltip } from '../tooltip'
import { bindInlineImagePlaceholdersAtAttachmentPositions } from '../inlineImages'
import {
  isPiSkillReadPath,
  parsePiReadArgs,
  parsePiTodo,
  parsePiTodoSummary,
  piTodoSummaryMarkdown,
  type PiTodoSummary,
  type PiTodoView,
} from '../piToolRendering'
import { chatSupported } from '../chatComposerOptions'
import {
  chatHistoryEntryFromMsg,
  countChatHistoryEntriesBefore,
  type ChatHistoryEntry,
} from '../chatInputHistory'
import GitBranchControl from '../components/GitBranchControl.vue'
import ChatRail from '../components/ChatRail.vue'

const props = defineProps<{
  agent: Agent
  session: SessionMeta
  messages: Msg[]
  /** 会话来自回收站 —— 只读查看，隐藏 重命名/恢复终端/删除/导出/统计 等操作。 */
  trashed?: boolean
  /** Live tail 状态：后端正在追这条 JSONL；为 true 时显示 "● Live" 徽章。 */
  live?: boolean
  /** Resume CLI 时使用的 cwd。空字符串时禁用「在窗口内对话」按钮。 */
  cwd?: string
  /** 非空 = live GUI chat 模式：底部挂 ChatComposer、隐藏只读专属操作按钮，
   *  `messages` 由父组件传入活跃会话的 reactive `msgs`。 */
  liveSession?: ChatSession | null
  /** live 模式下是否有「来源只读会话」可回看 —— 有才显示头部「切到 read」按钮。 */
  hasReadView?: boolean
  /** 只读详情页内的会话切换器是否可用 / 当前是否展开。 */
  sessionNavigatorEnabled?: boolean
  sessionNavigatorOpen?: boolean
  /** Pi's parent-linked transcript tree, supplied for read-only sessions. */
  piTree?: PiTreeNode[] | null
  piLeafId?: string | null
  piHasOlder?: boolean
  piLoadingOlder?: boolean
  piStats?: { user: number; assistant: number } | null
}>()

type ThinkingStep = { block: Block; messageIndex: number; blockIndex: number }
type DisplayBlockEntry = {
  kind: 'block' | 'thinking-group'
  block: Block
  blockIndex: number
  steps?: ThinkingStep[]
}
type ChatDisplayRow =
  | { kind: 'message'; key: string; sourceIndex: number; sourceIndices: number[] }
  | { kind: 'thinking-group'; key: string; sourceIndex: number; sourceIndices: number[]; thinkingSourceIndices: number[]; steps: ThinkingStep[]; hidden: boolean }

const emit = defineEmits<{
  back: []
  toggleSessionNavigator: []
  refresh: []
  delete: []
  /** 入口 2：让父组件 openOrFocusTui，开（或聚焦已有）一个 TUI tab。 */
  resumeHere: []
  /** 入口 3：把当前只读会话就地切到 GUI chat 模式。 */
  switchToChat: []
  /** live chat 头部：切回来源会话的只读详情（read 模式），会先释放 live Chat。 */
  switchToRead: []
  rename: []
  /** `/fork` 指令：把当前 live chat clone 成独立新会话并切过去（仅 live 模式、Claude）。 */
  fork: []
  /** 取消后编辑原提问：保留当前分支，另开只继承该提问之前上下文的新分支。 */
  editCancelled: [entry: ChatHistoryEntry, messageIndex: number, priorUserTurns: number]
  reveal: []
  copyId: []
  exportMd: []
  exportHtml: []
  exportJson: []
  restore: []
  /** 打开会话统计页 —— 原本住在 ChatTopbar 里，现挪进 chat-head 减少
   *  topbar + chat-head 两排 icon-only 按钮重叠的扫描负担。 */
  openSessionStats: []
  piLeafChange: [leafId: string]
  loadPiOlder: []
  loadPiAll: []
  archive: []
  /** 头部星标：把当前会话收藏 / 取消收藏到「Views」历史。 */
}>()

// GUI live chat 的全局停止快捷键：监听 ChatView 本身，避免依赖输入框是否实际收到 keydown。
// 与底部停止按钮共用 interruptChat，非 GUI/read-only 视图不会生效。
function onGuiEscape(e: KeyboardEvent) {
  const session = props.liveSession
  const target = e.target
  if (
    e.key !== 'Escape' ||
    e.repeat ||
    e.isComposing ||
    !(target instanceof HTMLTextAreaElement) ||
    !target.classList.contains('cc-textarea') ||
    !session ||
    session.turnState !== 'running'
  ) return
  e.preventDefault()
  e.stopPropagation()
  void interruptChat(session)
}

/** live 模式当前轮已运行秒数（由 chatSessions 的模块时钟驱动）。 */
const runningElapsedSec = computed(() => {
  const s = props.liveSession
  if (!s || s.turnState !== 'running') return 0
  return Math.max(0, Math.floor((chatNow.value - s.turnStartedAt) / 1000))
})
const runningElapsedLabel = computed(() => formatElapsedSeconds(runningElapsedSec.value))
type FinishedTurnFeedback = {
  sessionUiId: number
  outcome: 'completed' | 'cancelled' | 'failed'
  elapsed: string
  key: number
}

const finishedTurnFeedback = ref<FinishedTurnFeedback | null>(null)
let finishedTurnTimer = 0

function clearFinishedTurnFeedback() {
  window.clearTimeout(finishedTurnTimer)
  finishedTurnFeedback.value = null
}

/** 当前轮结束后保留一小段成功/失败/取消反馈，避免运行状态行瞬间消失。 */
watch(
  () => [props.liveSession?.uiId ?? null, props.liveSession?.turnState ?? 'idle'] as const,
  ([uiId, state], [previousUiId, previousState]) => {
    const session = props.liveSession
    if (!session || uiId !== previousUiId) {
      clearFinishedTurnFeedback()
      return
    }
    if (state === 'running') {
      clearFinishedTurnFeedback()
      return
    }
    if (previousState !== 'running' || state !== 'idle') return
    const outcome = session.lastTurnOutcome ?? 'completed'
    finishedTurnFeedback.value = {
      sessionUiId: session.uiId,
      outcome,
      elapsed: formatElapsedSeconds(Math.ceil(session.lastTurnMs / 1000)),
      key: Date.now(),
    }
    window.clearTimeout(finishedTurnTimer)
    finishedTurnTimer = window.setTimeout(() => {
      finishedTurnFeedback.value = null
    }, 1050)
  },
)

const runningToolActivity = computed(() => {
  const session = props.liveSession
  if (!session || session.turnState !== 'running' || showToolCalls.value) return null
  // 交互式确认卡片本身已经说明“需要用户操作”，不要用旧的工具名抢占状态行。
  if (session.pendingPermissions.length || session.pendingQuestions.length) return null
  const activity = session.toolActivity
  if (activity && (activity.phase === 'calling' || chatNow.value - activity.updatedAt <= 1800)) {
    return activity
  }
  // 完成/失败反馈过期后，恢复仍在运行的并行工具中最新的一项。
  return session.toolActivities[session.toolActivities.length - 1] ?? activity ?? null
})

const runningToolStale = computed(() => {
  const activity = runningToolActivity.value
  return !!activity && activity.phase !== 'calling' && chatNow.value - activity.updatedAt > 1800
})

const runningToolLabel = computed(() => {
  const activity = runningToolActivity.value
  if (!activity) return ''
  const target = activity.summary.command
    ? `: ${activity.summary.command}`
    : activity.summary.target
      ? ` ${activity.summary.target}`
      : ''
  if (activity.summary.kind === 'callTool') {
    const name = activity.summary.target || activity.toolName
    if (runningToolStale.value) return t('chat.running.toolLastAction', { name })
    if (activity.phase === 'calling') return t('chat.running.toolCalling', { name })
    if (activity.phase === 'failed') return t('chat.running.toolFailed', { name })
    return t('chat.running.toolResult', { name })
  }
  const action = t(`chat.running.action.${activity.summary.kind}`)
  if (runningToolStale.value) return t('chat.running.toolLastActionAction', { action, target })
  if (activity.phase === 'calling') return t('chat.running.toolCallingAction', { action, target })
  if (activity.phase === 'failed') return t('chat.running.toolFailedAction', { action, target })
  return t('chat.running.toolResultAction', { action, target })
})

const runningToolKey = computed(() => {
  const activity = runningToolActivity.value
  return activity
    ? `${activity.phase}:${runningToolStale.value ? 'stale' : 'fresh'}:${activity.toolId ?? activity.toolName}:${activity.summary.kind}:${activity.summary.target ?? ''}:${activity.summary.command ?? ''}:${activity.updatedAt}`
    : ''
})

const runningFeedback = computed(() => {
  const session = props.liveSession
  if (!session) return null
  if (session.turnState === 'running') return { kind: 'running' as const }
  const finished = finishedTurnFeedback.value
  if (finished?.sessionUiId !== session.uiId) return null
  return {
    kind: finished.outcome,
    elapsed: finished.elapsed,
    key: finished.key,
  }
})

const finishedTurnLabel = computed(() => {
  const feedback = runningFeedback.value
  if (!feedback || feedback.kind === 'running') return ''
  if (feedback.kind === 'failed') return t('chat.running.failed')
  if (feedback.kind === 'cancelled') return t('chat.running.cancelled')
  return t('chat.running.completed')
})

/** 进行中状态动词：网络重试时 → 「请求失败 · 重试中 (n/N)」；流式 thinking → 「思考中」；
 *  否则「处理中」（参考 Claude 客户端）。 */
const runningVerb = computed(() => {
  const r = props.liveSession?.retry
  if (r) {
    return r.attempt && r.max
      ? t('chat.running.retryingN', { n: r.attempt, max: r.max })
      : t('chat.running.retrying')
  }
  if (props.liveSession?.pendingPermissions.length || props.liveSession?.pendingQuestions.length) {
    return t('chat.running.waitingForInput')
  }
  return props.liveSession?.live?.kind === 'thinking' ? t('chat.running.thinking') : t('chat.running.working')
})

function toggleTools() {
  toolsCollapsed.value = !toolsCollapsed.value
}

// Resume 按钮是否可用：回收站、缺 session id、缺 cwd 时禁用。
const sessionArchived = computed(() => !!props.session.codexArchived)
const historyOnly = computed(() => sessionHistoryOnly(props.agent, props.session.path))
const canManageFile = computed(() => sessionCanManageFile(props.agent, props.session.path))
const canResumeHere = computed(
  () => !props.trashed && !sessionArchived.value && !historyOnly.value && !!props.session.id && !!props.cwd,
)

// 只读页可临时覆盖全局「显示工具调用」设置。该值不落盘，切换到另一会话时也会复位，
// 方便用户偶尔检查某一段工具过程而不打扰平时紧凑的阅读视图。
const readToolCallsOverride = ref<boolean | null>(null)
const readToolCallsVisible = computed(() =>
  props.liveSession ? showToolCalls.value : readToolCallsOverride.value ?? showToolCalls.value,
)
function toggleReadToolCalls() {
  readToolCallsOverride.value = !readToolCallsVisible.value
}
const readThinkingOverride = ref<boolean | null>(null)
const readThinkingVisible = computed(() =>
  props.liveSession ? showThinking.value : readThinkingOverride.value ?? showThinking.value,
)
function toggleReadThinking() {
  readThinkingOverride.value = !readThinkingVisible.value
}
watch(
  () => `${props.session.id}:${props.session.path}`,
  () => {
    readToolCallsOverride.value = null
    readThinkingOverride.value = null
  },
)

function isToolOnly(m: Msg): boolean {
  return m.role === 'user' && m.blocks.every((b) => b.kind === 'tool_result' || (b.kind === 'image' && b.toolId))
}

function isAskUserQuestion(b: Block): boolean {
  return b.kind === 'tool_use' && (b.toolName === 'AskUserQuestion' || b.toolName === 'ask_user_question')
}

/** AskUserQuestion 是 Claude 发起的工具调用。即使遇到旧 transcript 把这类
 * block 放在 user 外壳里，也按 assistant 视觉归属，避免把模型提问显示成「Me」。 */
function effectiveRole(m: Msg): Msg['role'] {
  return m.role === 'assistant' || m.blocks.some(isAskUserQuestion) ? 'assistant' : m.role
}

function askUserQuestionRequest(b: Block): ChatQuestionRequest | null {
  if (!isAskUserQuestion(b)) return null
  return parseQuestionRequest(b.toolInput ?? '', b.toolId ?? 'history-question')
}

function toolLabel(b: Block): string {
  if (b.kind === 'tool_use') return t('tool.call', { name: b.toolName ?? '' })
  return ''
}

/** thinking block 本身没有耗时字段。用其消息时间与前一条带时间戳的消息相减，
 *  作为可解释的近似值；过短或过长的间隔不显示，避免把排队/离线时长误称为思考时间。 */
function thinkingElapsedLabel(messageIndex: number): string | null {
  const current = Date.parse(props.messages[messageIndex]?.timestamp ?? '')
  if (!Number.isFinite(current)) return null

  for (let i = messageIndex - 1; i >= 0; i -= 1) {
    const previous = Date.parse(props.messages[i]?.timestamp ?? '')
    if (!Number.isFinite(previous)) continue
    const elapsedMs = current - previous
    if (elapsedMs < 400 || elapsedMs > 5 * 60_000) return null
    return formatElapsedSeconds(Math.max(1, Math.round(elapsedMs / 1000)))
  }
  return null
}

function thinkingLabel(messageIndex: number): string {
  const elapsed = thinkingElapsedLabel(messageIndex)
  return elapsed
    ? t('tool.thinkingDone', { duration: elapsed })
    : t('tool.thinkingDoneNoDuration')
}

const historicalExecutionTimes = computed(() => historicalMessageExecutionMs(props.messages))

function messageExecutionLabel(m: Msg, messageIndex: number): string | null {
  const executionMs = m.executionMs ?? historicalExecutionTimes.value.get(messageIndex)
  if (executionMs == null || !Number.isFinite(executionMs)) return null
  return formatElapsedSeconds(Math.max(1, Math.floor(executionMs / 1000)))
}

function isCodexInlineCodeToolUse(b: Block): boolean {
  return props.agent === 'codex' && b.kind === 'tool_use' && b.toolName === 'apply_patch' && !b.isError
}

function isStructuredFileChangeToolUse(b: Block): boolean {
  return b.kind === 'tool_use' && !!b.filePath && !!b.fileChangeType
}

// Pi's native edit/write tools carry their file contents in the JSON arguments
// rather than the structured diff fields used by Codex. Render those arguments
// as an always-visible code block so the change is inspectable without opening
// a generic tool details disclosure.
function isPiFileMutationToolUse(b: Block): boolean {
  return isPiFamily(props.agent) && b.kind === 'tool_use' && !b.isError && isFileMutatingToolName(b.toolName)
}

function isPiTodoToolUse(b: Block): boolean {
  return isPiFamily(props.agent) && b.kind === 'tool_use' && b.toolName === 'todo'
}

function piReadArgs(b: Block) {
  return isPiFamily(props.agent) && b.kind === 'tool_use' && b.toolName === 'read'
    ? parsePiReadArgs(b.toolInput ?? '')
    : null
}

function isPiSkillReadToolUse(b: Block): boolean {
  const args = piReadArgs(b)
  return !!args && isPiSkillReadPath(args.path)
}

function piSkillName(b: Block): string {
  const path = piReadArgs(b)?.path ?? ''
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 2] ?? 'skill'
}

function piToolResultFor(b: Block): Block | undefined {
  return b.toolId ? resultByToolId.value.get(b.toolId) : undefined
}

function piTodoView(b: Block): PiTodoView | null {
  if (!isPiTodoToolUse(b)) return null
  const view = parsePiTodo(b.toolInput ?? '', piToolResultFor(b)?.text ?? '')
  if (!view || !/^#\d+$/.test(view.subject)) return view
  return { ...view, subject: piTodoSubjectById.value.get(view.subject.slice(1)) ?? view.subject }
}

function isPiSpecialToolUse(b: Block): boolean {
  return isPiTodoToolUse(b) || isPiSkillReadToolUse(b)
}

function isPiSpecialToolResult(b: Block): boolean {
  if (!isPiFamily(props.agent) || b.kind !== 'tool_result' || !b.toolId) return false
  if (b.piTodoSummary) return true
  const source = toolUseById.value.get(b.toolId)
  return !!source && isPiSpecialToolUse(source)
}

function piTodoSummaryForResult(b: Block): PiTodoSummary | null {
  if (!isPiFamily(props.agent) || b.kind !== 'tool_result') return null
  return parsePiTodoSummary(b.piTodoSummary)
}

const latestPiTodoSummaryId = computed(() => {
  let latest: string | undefined
  for (const message of props.messages) {
    for (const block of message.blocks) {
      if (block.kind === 'tool_result' && block.toolId && parsePiTodoSummary(block.piTodoSummary)) {
        latest = block.toolId
      }
    }
  }
  return latest
})

function shouldRenderPiTodoSummary(b: Block): boolean {
  return b.kind === 'tool_result'
    && !!b.toolId
    && b.toolId === latestPiTodoSummaryId.value
    && !!piTodoSummaryForResult(b)
}

function renderNumberedCodeHtml(html: string): string {
  const lines = html.split('\n')
  return lines
    .map((line, i) => {
      const content = line || '&nbsp;'
      return `<div class="inline-code-line"><span class="inline-code-no">${i + 1}</span><span class="inline-code-text">${content}</span></div>`
    })
    .join('')
}

function toolUseCodeHtml(b: Block): string {
  const input = b.toolInput ?? ''
  if (isPiFileMutationToolUse(b)) {
    const rendered = renderPiFileChangeHtml(input, props.cwd)
    if (rendered) return rendered
  }
  if (isCodexInlineCodeToolUse(b)) {
    const rendered = renderCodexApplyPatchHtml(input, props.cwd)
    if (rendered) return rendered
  }
  const highlighted = looksLikeDiff(input)
    ? highlightDiff(input)
    : prettifyAndHighlightJson(input)
  return renderNumberedCodeHtml(highlighted)
}

function fileChangeToolHtml(b: Block): string {
  if (!b.filePath) return ''
  return renderCodexFileChangeHtml(b.diff, b.filePath, b.fileChangeType, props.cwd)
}

function isCodexApplyPatchStructured(b: Block): boolean {
  return isCodexInlineCodeToolUse(b) && !!renderCodexApplyPatchHtml(b.toolInput ?? '', props.cwd)
}

function toolUseCodeClass(b: Block): string[] {
  if (isCodexApplyPatchStructured(b) || isPiFileMutationToolUse(b) && !!renderPiFileChangeHtml(b.toolInput ?? '', props.cwd)) {
    return ['codex-apply-patch']
  }
  return ['code-block', looksLikeDiff(b.toolInput ?? '') ? 'lang-diff' : 'lang-json']
}

// 搜索范围分类 —— 给 .msg-row / tool_use <details> 打 data-search-scope，
// applySearch 沿祖先链找最近的 scope 决定是否收录该文本节点。
//   'user' / 'assistant'：用户消息 / 助手文本（含 thinking）
//   'tools-edit'：文件改动型工具（与 'agent' 选项合并）
//   'tools-other'：其它工具调用（与 'tools' 选项匹配）
function rowScope(m: Msg): string {
  if (isToolOnly(m)) return m.blocks.some((b) => isFileChangeResult(b)) ? 'tools-edit' : 'tools-other'
  // 系统注入块不是用户 prose 也不是助手回复 —— 给个独立 scope，只在「全部」筛选下命中。
  if (m.metaKind) return 'meta'
  return effectiveRole(m)
}
function toolUseScope(b: Block): string {
  return isFileMutatingToolName(b.toolName) ? 'tools-edit' : 'tools-other'
}

const resultByToolId = computed(() => {
  const map = new Map<string, Block>()
  for (const m of props.messages) {
    for (const b of m.blocks) {
      if (b.kind === 'tool_result' && b.toolId) {
        const previous = map.get(b.toolId)
        if (shouldPreferToolResult(b, previous)) map.set(b.toolId, b)
      }
    }
  }
  return map
})

const toolUseById = computed(() => {
  const map = new Map<string, Block>()
  for (const m of props.messages) {
    for (const b of m.blocks) {
      if (b.kind === 'tool_use' && b.toolId) map.set(b.toolId, b)
    }
  }
  return map
})

// Pi todo update calls carry only a numeric id. Build the subject index from
// the create call's persisted result (`Created #1: ...`) once per transcript.
const piTodoSubjectById = computed(() => {
  const map = new Map<string, string>()
  if (!isPiFamily(props.agent)) return map
  for (const message of props.messages) {
    for (const block of message.blocks) {
      if (!isPiTodoToolUse(block)) continue
      let input: { id?: string | number; subject?: string } | null = null
      try {
        input = JSON.parse(block.toolInput ?? '') as { id?: string | number; subject?: string }
      } catch {
        continue
      }
      const subject = typeof input.subject === 'string' ? input.subject.trim() : ''
      if (!subject) continue
      const resultId = /(?:Created|Updated)\s+#(\d+)\b/i.exec(piToolResultFor(block)?.text ?? '')?.[1]
      const id = input.id != null ? String(input.id) : resultId
      if (id) map.set(id, subject)
    }
  }
  return map
})

const inlinedResultIds = computed(() => {
  const set = new Set<string>()
  for (const m of props.messages) {
    for (const b of m.blocks) {
      if (
        b.kind === 'tool_use' &&
        b.toolId &&
        resultByToolId.value.has(b.toolId) &&
        !shouldAttachToolResult(b, resultByToolId.value.get(b.toolId))
      ) {
        set.add(b.toolId)
      }
    }
  }
  return set
})

function inlinedResultFor(b: Block): Block | undefined {
  if (b.kind !== 'tool_use' || !b.toolId) return undefined
  if (!inlinedResultIds.value.has(b.toolId)) return undefined
  return resultByToolId.value.get(b.toolId)
}

function isInlinedResult(b: Block): boolean {
  return b.kind === 'tool_result' && !!b.toolId && inlinedResultIds.value.has(b.toolId)
}

// 文件改动型 tool_result（structuredPatch diff）整块挂回发起它的 assistant tool_use 行内：
// 渲染在气泡下方、时间行上方，让「Tool call · Edit + File change + 时间」成为同一条消息的
// 整体（之前 diff 自成一行、时间夹在调用卡与 diff 之间，看着像断开两段）。其独立 tool-only
// 行随之隐藏。与 inlinedResult* 互斥：非文件改动型仍内嵌进调用卡。
const attachedResultIds = computed(() => {
  const set = new Set<string>()
  for (const m of props.messages) {
    for (const b of m.blocks) {
      if (
        b.kind === 'tool_use' &&
        b.toolId &&
        resultByToolId.value.has(b.toolId) &&
        shouldAttachToolResult(b, resultByToolId.value.get(b.toolId))
      ) {
        set.add(b.toolId)
      }
    }
  }
  return set
})

function attachedResultFor(b: Block): Block | undefined {
  if (b.kind !== 'tool_use' || !b.toolId) return undefined
  if (!attachedResultIds.value.has(b.toolId)) return undefined
  return resultByToolId.value.get(b.toolId)
}

function isAttachedResult(b: Block): boolean {
  return b.kind === 'tool_result' && !!b.toolId && attachedResultIds.value.has(b.toolId)
}

/** Codex apply_patch 的输入已经渲染成带路径和行级 diff 的文件变更卡。其成功回执通常只是
 * “Done” 一类协议确认，继续放在卡片下方只会制造一个无信息量的 Tool result。失败回执仍要
 * 保留，以免吞掉诊断信息；无法解析为 patch 的旧记录也保留原结果作为兜底。 */
function shouldShowAttachedResult(b: Block): boolean {
  const result = attachedResultFor(b)
  if (!result) return false
  if (props.agent === 'kimicode') return false
  // Pi's successful edit/write result only repeats the file change. The
  // structured diff card above is the single source of truth; retain failures.
  if (isPiFamily(props.agent) && isFileMutatingToolName(toolUseById.value.get(b.toolId ?? '')?.toolName)) {
    return result.isError
  }
  return result.isError || !isCodexApplyPatchStructured(b)
}

function shouldHideToolResult(b: Block): boolean {
  if (b.kind !== 'tool_result' || !b.toolId) return false
  if (isPiSpecialToolResult(b) && !piTodoSummaryForResult(b)) return true
  const sourceTool = toolUseById.value.get(b.toolId)
  if (sourceTool && isAskUserQuestion(sourceTool)) return true
  return !!sourceTool && isCodexInlineCodeToolUse(sourceTool)
}

/** 文件变更结果不受「显示工具调用」开关影响。除了自身的 structured diff / filePath 外，
 * 也兜住 Write/Edit/apply_patch 等已知写文件工具返回的简短成功结果。 */
function isAlwaysVisibleToolResult(b: Block): boolean {
  if (b.kind !== 'tool_result') return false
  const sourceTool = b.toolId ? toolUseById.value.get(b.toolId) : undefined
  return isFileChangeResult(b) || !!sourceTool && shouldAttachToolResult(sourceTool, b)
}

/** 普通过程性工具默认隐藏；AskUserQuestion 是用户交互卡，始终可见。Codex apply_patch
 * 的输入本身可能是唯一的结构化 patch，保留它作为文件变更内容的兜底展示。 */
function shouldShowToolUse(b: Block): boolean {
  if (b.kind !== 'tool_use') return false
  if (isAskUserQuestion(b)) return true
  if (isPiSpecialToolUse(b)) return true
  // Failure diagnostics are actionable and must remain visible even when the
  // session's ordinary tool-call display is disabled.
  if (b.isError) return true
  // File mutations are part of the user's requested code change, not merely
  // process noise. Keep their arguments visible for every agent (Pi uses the
  // lowercase `edit` / `write` names), even when ordinary tool calls are hidden.
  if (isFileMutatingToolName(b.toolName)) return true
  if (readToolCallsVisible.value) return true
  return isCodexInlineCodeToolUse(b)
}

/** 已内联或已挂到文件变更卡的结果不在原位置重复渲染。其余普通结果受开关控制，
 * 文件结果则强制保留。 */
function shouldShowToolResult(b: Block): boolean {
  if (b.kind !== 'tool_result') return false
  if (piTodoSummaryForResult(b)) return shouldRenderPiTodoSummary(b)
  if (props.agent === 'kimicode') return false
  if (shouldHideToolResult(b) || isInlinedResult(b) || isAttachedResult(b)) return false
  return b.isError || readToolCallsVisible.value || isAlwaysVisibleToolResult(b)
}

function askUserQuestionResult(b: Block): Block | undefined {
  if (!isAskUserQuestion(b) || !b.toolId) return undefined
  return resultByToolId.value.get(b.toolId)
}

function rowHasContent(m: Msg): boolean {
  // Local-command caveat user messages are pure plumbing — hide the row entirely.
  if (isCaveatOnlyMsg(m)) return false
  // The actual AskUserQuestion card is rendered on Claude's side; the explicit
  // tool-test instruction is protocol scaffolding and would only duplicate it.
  if (isAskUserQuestionInstructionOnlyMsg(m)) return false
  return m.blocks.some((b) => {
    if (b.kind === 'text' || b.kind === 'file' || b.kind === 'image') return true
    if (b.kind === 'thinking') return readThinkingVisible.value
    if (b.kind === 'tool_use') return shouldShowToolUse(b) || !!attachedResultFor(b)
    return shouldShowToolResult(b)
  })
}

function isHiddenToolBlock(block: Block): boolean {
  if (block.kind === 'tool_use') return !shouldShowToolUse(block)
  if (block.kind === 'tool_result') return !shouldShowToolResult(block)
  return false
}

/** Some agents store each reasoning/tool-call cycle across assistant and user
 * protocol records (Claude uses user-role tool_result rows). Hidden tool rows
 * should not split one visible reasoning sequence into separate cards. */
function isThinkingDisplayMessage(m: Msg): boolean {
  return !m.metaKind && effectiveRole(m) === 'assistant' &&
    m.blocks.some((block) => block.kind === 'thinking') &&
    m.blocks.every((block) => block.kind === 'thinking' || isHiddenToolBlock(block))
}

function isHiddenToolOnlyMessage(m: Msg): boolean {
  const role = effectiveRole(m)
  if (m.metaKind || m.blocks.length === 0 || (role !== 'assistant' && role !== 'user')) return false
  return m.blocks.every((block) => {
    if (block.kind === 'tool_result') return isHiddenToolBlock(block)
    return role === 'assistant' && block.kind === 'tool_use' && isHiddenToolBlock(block)
  })
}

/** Consecutive reasoning blocks in a mixed assistant message become one folded display entry.
 * Their original block indices stay attached so tool-result routing and search still use source data. */
function displayBlocks(m: Msg, messageIndex: number): DisplayBlockEntry[] {
  const entries: DisplayBlockEntry[] = []
  for (let i = 0; i < m.blocks.length;) {
    const block = m.blocks[i]
    if (block.kind === 'thinking' && !readThinkingVisible.value) {
      i += 1
      continue
    }
    if (block.kind === 'thinking') {
      let end = i + 1
      while (end < m.blocks.length && m.blocks[end].kind === 'thinking') end += 1
      const steps = m.blocks.slice(i, end).map((step, offset) => ({
        block: step,
        messageIndex,
        blockIndex: i + offset,
      }))
      if (steps.length > 1) {
        entries.push({ kind: 'thinking-group', block, blockIndex: i, steps })
        i = end
        continue
      }
    }
    entries.push({ kind: 'block', block, blockIndex: i })
    i += 1
  }
  return entries
}

// ---- 图片：缩略图浮在气泡上方（参考 Claude 客户端），不进灰底气泡 ----
function imageSrcUrl(src: string): string {
  if (!src) return ''
  if (src.startsWith('data:') || src.startsWith('http:') || src.startsWith('https:')) {
    return src
  }
  try {
    return convertFileSrc(src)
  } catch (e) {
    console.error('convertFileSrc error:', e)
    return src
  }
}

function imageUnavailable(block: Block): boolean {
  return !!block.imageUnavailable || (!!block.imageSrc && failedImagePaths.value.has(block.imageSrc))
}

function markImageUnavailable(block: Block): void {
  if (!block.imageSrc || failedImagePaths.value.has(block.imageSrc)) return
  failedImagePaths.value = new Set(failedImagePaths.value).add(block.imageSrc)
}

function imageBlocks(m: Msg): Block[] {
  const images: Block[] = []
  const positions: number[] = []
  let attachmentPosition = 0
  for (const block of m.blocks) {
    if (block.kind === 'image') {
      attachmentPosition += 1
      if (block.imageSrc) {
        images.push(block)
        positions.push(attachmentPosition)
      }
    } else if (block.kind === 'file' && block.filePath) {
      attachmentPosition += 1
    }
  }
  // Older rollout JSONL records contain the visible `[Image #N]` token in the
  // text block but do not persist inlinePlaceholder on the image block. The N
  // counts all attachments (files + images), so bind using the original
  // attachment positions rather than the image-only array index.
  const text = m.blocks
    .filter((b) => b.kind === 'text')
    .map((b) => b.text ?? '')
    .join('')
  return bindInlineImagePlaceholdersAtAttachmentPositions(text, images, positions)
}

function openImagePreview(m: Msg, block: Block): void {
  const blocks = imageBlocks(m).filter((item) => !imageUnavailable(item))
  const index = blocks.indexOf(block)
  if (index < 0) return
  openLightbox(blocks.map((item) => imageSrcUrl(item.imageSrc!)), index)
}
// 图片缩略图单独展示，但正文仍保留 CLI 写入的 [Image #n] 占位符。
// 占位符是图片与正文的语义锚点，尤其是同一条消息包含多张图片时不能省略。
function bubbleText(m: Msg, raw: string): string {
  let text = raw
  if (m.blocks.some(isCodexPluginFileBlock)) text = text.replace(/^\[\s*/, '')
  return text
}
// 用户消息以 /命令 开头时，把开头那段 /token 标蓝（对齐输入框命令高亮 + 官方客户端渲染）。
// 只处理开头：renderText 把首段文本包成 <div class="text-run">，正则只命中首段开头的 /token
// （[^\s<]+ 到空白或下一个标签为止），不碰正文里别处的斜杠；非 / 开头的消息原样返回。
function renderBubble(m: Msg, raw: string): string {
  const text = bubbleText(m, raw)
  let html = renderText(text)
  if (effectiveRole(m) === 'user' && /^[/$]\S/.test(text)) {
    html = html.replace(
      /(<div class="text-run">)([/$][^\s<]+)/,
      '$1<span class="cmd-name">$2</span>',
    )
  }
  if (effectiveRole(m) === 'user' && props.agent === 'codex' && text.includes('@')) {
    html = renderCodexPluginMentionHtmlText(html)
  }
  return injectCmdDesc(html)
}

// ---- 命令描述：hover 蓝色命令 token 时显示其描述 ----
// 描述来自扫描当前项目可用的 commands/skills（与输入框 slash 列表同源；codex 暂为空）。
// 内置命令（/config、/clear 等）不在扫描列表里 → 无描述、hover 即无提示。
const cmdDesc = ref<Record<string, string>>({})
async function loadCmdDescriptions() {
  const cwd = props.cwd || props.session.cwd || ''
  try {
    const list = await agentChatSlashCommands(props.agent, cwd)
    const map: Record<string, string> = {}
    for (const c of list) if (c.description) map[c.name] = c.description
    cmdDesc.value = map
  } catch {
    cmdDesc.value = {}
  }
}
watch(
  () => [props.agent, props.cwd, props.session.path],
  () => void loadCmdDescriptions(),
  { immediate: true },
)
// 给已识别命令的 cmd-name 注入 data-cmd-desc（hover 读它显示 tip）。覆盖 <code>（转录
// <command-name>）与 <span>（纯文本开头 token）两种载体；无描述的不加。读 cmdDesc 建立响应依赖，
// 描述异步加载完后气泡自动重渲染。
function injectCmdDesc(html: string): string {
  const map = cmdDesc.value
  if (!html.includes('cmd-name') || !Object.keys(map).length) return html
  return html.replace(
    /<(code|span)([^>]*\bcmd-name\b[^>]*)>([/$][^<\s]+)<\/\1>/g,
    (full, tag, attrs, name) => {
      const desc = map[name.slice(1)]
      return desc ? `<${tag}${attrs} data-cmd-desc="${escapeAttr(desc)}">${name}</${tag}>` : full
    },
  )
}
function escapeAttr(s: string): string {
  const t = s.length > 200 ? s.slice(0, 200) + '…' : s
  return t
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
// ---- 文件附件：文件 chip 浮在气泡上方（参考目标样式），点击用系统默认程序打开 ----
// 栅格图扩展名：这类附件已作为缩略图展示，同条消息里不再重复出文件 chip。
const IMAGE_CHIP_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'heif', 'avif', 'tiff', 'ico',
])
function isImagePath(path: string): boolean {
  return IMAGE_CHIP_EXTS.has(path.split('.').pop()?.toLowerCase() ?? '')
}
function fileBlocks(m: Msg): Block[] {
  const hasThumbs = m.blocks.some((b) => b.kind === 'image' && b.imageSrc)
  const files = m.blocks.filter(
    (b) => b.kind === 'file' && b.filePath && !isCodexPluginFileBlock(b) && !(hasThumbs && isImagePath(b.filePath)),
  )
  return files
}
function isCodexPluginFileBlock(b: Block): boolean {
  return !!(b.kind === 'file' && b.filePath && codexPluginLinkForUri(b.filePath))
}
function codexPluginFileHtml(b: Block): string {
  return b.filePath ? renderCodexPluginLinkHtml('', b.filePath, escapeHtml) ?? '' : ''
}
// 文件名 = 路径 basename（兼容 `/` 与 `\`）；空则回退整段路径。
function fileName(path: string): string {
  const norm = path.replace(/[/\\]+$/, '')
  const base = norm.split(/[/\\]/).pop() ?? ''
  return base || path
}
function openFile(b: Block) {
  if (!b.filePath) return
  void openPathExternal(b.filePath, props.cwd || props.session?.cwd).catch(() => {})
}

// `/context` 报告（`## Context Usage` markdown）有两条来源：① live stream —— 一条
// assistant 消息（model `<synthetic>`），正文是裸 markdown；② 刷新/离线回看 —— 落盘的
// system/local_command 记录被还原成 command-output 折叠块，正文外面包着 <local-command-stdout>。
// 两者都先经 cleanMetaText 去壳（裸文本则原样返回），命中 `## Context Usage` 就升级成可折叠的
// ContextWindowCard。先用 startsWith 廉价过滤，再 parseContextUsage 严格确认；按文本缓存避免重解析。
const ctxUsageCache = new Map<string, ContextUsage | null>()
function contextUsageOf(m: Msg): ContextUsage | null {
  if (effectiveRole(m) !== 'assistant' && m.metaKind !== 'command-output') return null
  // 廉价子串过滤在前（每行 class 绑定都会调本函数）；命中的极少数块才去壳 + 严格确认结构。
  const b = m.blocks.find((x) => x.kind === 'text' && x.text && x.text.includes('## Context Usage'))
  if (!b?.text) return null
  const txt = cleanMetaText(b.text)
  if (!txt.startsWith('## Context Usage')) return null
  if (!ctxUsageCache.has(txt)) ctxUsageCache.set(txt, parseContextUsage(txt))
  return ctxUsageCache.get(txt)!
}

// 气泡是否还有非图片 / 非文件正文 —— 纯图片 / 纯文件消息不渲染空灰泡，只留上方缩略图 / chip。
function hasBubbleBody(m: Msg): boolean {
  return m.blocks.some((b) => {
    if (b.kind === 'image') return false
    if (b.kind === 'file') return isCodexPluginFileBlock(b)
    if (b.kind === 'text') return bubbleText(m, b.text ?? '').trim().length > 0
    return true
  })
}


// ---- 消息右键隐藏 ----
// 按 session path 在 localStorage 中存一组隐藏的消息标识（uuid 或索引）。
// 隐藏状态纯前端，不修改 JSONL 文件，三个 agent 通用。
function hiddenStorageKey(): string {
  return `hidden:${props.session.path}`
}
function loadHiddenSet(): Set<string> {
  try {
    const raw = localStorage.getItem(hiddenStorageKey())
    return raw ? new Set(JSON.parse(raw)) : new Set()
  } catch {
    return new Set()
  }
}
function saveHiddenSet(set: Set<string>) {
  if (set.size === 0) {
    localStorage.removeItem(hiddenStorageKey())
  } else {
    localStorage.setItem(hiddenStorageKey(), JSON.stringify([...set]))
  }
}

const hiddenIds = ref<Set<string>>(new Set())
const showHidden = ref(false)

function msgKey(m: Msg, idx: number): string {
  return m.uuid || `idx:${idx}`
}

function isHidden(m: Msg, idx: number): boolean {
  return hiddenIds.value.has(msgKey(m, idx))
}

const hiddenCount = computed(() => hiddenIds.value.size)

function toggleHideMsg(m: Msg, idx: number) {
  const key = msgKey(m, idx)
  const set = new Set(hiddenIds.value)
  if (set.has(key)) {
    set.delete(key)
  } else {
    set.add(key)
  }
  hiddenIds.value = set
  saveHiddenSet(set)
}

function toggleHideThinkingGroup(group: Extract<ChatDisplayRow, { kind: 'thinking-group' }>) {
  const set = new Set(hiddenIds.value)
  const shouldHide = !group.hidden
  for (const index of group.thinkingSourceIndices) {
    const key = msgKey(props.messages[index], index)
    if (shouldHide) set.add(key)
    else set.delete(key)
  }
  hiddenIds.value = set
  saveHiddenSet(set)
}

// 当前悬停的消息键。用 JS 状态而非纯 CSS :hover 来驱动操作行的显隐——live chat 流式
// 重渲染时 Chromium 的 :hover 伪类可能「粘」在旧行上，导致多行操作行同时常亮、移走也不
// 收（用户反馈：hover A 再 hover 别的都不自动隐藏）。改成 mouseenter/leave 维护单一键，
// 任一时刻只有一行 row-active，互斥且确定性收起。
const hoveredKey = ref<string | null>(null)

// 最近一轮被取消时，只允许编辑该轮最后一条真实用户输入。中断标记、系统注入记录和
// assistant/tool 消息都会被 chatHistoryEntryFromMsg 排除；普通完成轮次不显示入口。
const cancelledPrompt = computed<{ index: number; entry: ChatHistoryEntry } | null>(() => {
  const session = props.liveSession
  if (
    !session ||
    session.status !== 'running' ||
    session.turnState !== 'idle' ||
    session.lastTurnOutcome !== 'cancelled'
  ) return null
  for (let index = props.messages.length - 1; index >= 0; index -= 1) {
    const entry = chatHistoryEntryFromMsg(props.messages[index])
    if (entry) return { index, entry }
  }
  return null
})

function editCancelledPrompt() {
  const prompt = cancelledPrompt.value
  if (!prompt) return
  emit(
    'editCancelled',
    prompt.entry,
    prompt.index,
    countChatHistoryEntriesBefore(props.messages, prompt.index),
  )
}

// ---- 消息悬停操作：复制原文 ----
// 复制成功后短暂把对应消息的图标切成对勾（按 msgKey 记一个键，避免影响其它消息）。
const copiedMsgKey = ref<string | null>(null)
let copiedResetTimer = 0
function copyMsg(m: Msg, idx: number) {
  const text = m.blocks
    .filter((b) => b.kind === 'text')
    .map((b) => b.text ?? '')
    .join('\n\n')
    .trim()
  if (!text) return
  void navigator.clipboard?.writeText(text)
  const key = msgKey(m, idx)
  copiedMsgKey.value = key
  window.clearTimeout(copiedResetTimer)
  copiedResetTimer = window.setTimeout(() => {
    if (copiedMsgKey.value === key) copiedMsgKey.value = null
  }, 1200)
}

// 切换会话时重新加载隐藏集合
watch(
  () => props.session.path,
  () => {
    hiddenIds.value = loadHiddenSet()
    showHidden.value = false
  },
  { immediate: true },
)

// 隐藏消息现由气泡下方的悬停操作行接管；右键恢复浏览器默认行为（选中复制等），
// 不再弹自定义菜单。

const assistantName = computed(() => agentLabel(props.agent))

function formatModelName(modelName: string): string {
  if (!modelName) return ''
  return modelName.replace(/\s*\([^)]*\)$/, '').trim()
}

function systemEventLabel(m: Msg): string | null {
  const ev = parseSystemEvent(m)
  if (!ev) return null
  if (ev.kind === 'rename') return t('chat.systemEvent.rename', { name: ev.name })
  if (ev.kind === 'interrupt') return t('chat.systemEvent.interrupted')
  return null
}

// 系统注入的 user 记录（metaKind）—— 后端 claude 源打的标记。映射到本地化标题，
// 前端据此把它们渲染成低调的「系统」块而非「Me」气泡。
const META_KIND_KEY: Record<string, string> = {
  compact: 'chat.metaKind.compact',
  meta: 'chat.metaKind.meta',
  recap: 'chat.metaKind.recap',
  'task-notification': 'chat.metaKind.taskNotification',
  system: 'chat.metaKind.system',
  'command-output': 'chat.metaKind.commandOutput',
  'teammate-message': 'chat.metaKind.teammateMessage',
  cancelled: 'chat.metaKind.cancelled',
}
function metaKindLabel(kind: string | undefined): string {
  if (!kind) return ''
  return t(META_KIND_KEY[kind] ?? 'chat.metaKind.system')
}

/** 命令输出和系统说明与 thinking 同属低优先级过程信息：沿用轻量折叠样式，
 *  但以终端 / 信息 / 提醒图标明确区分来源。Task notification 与 Context Summary
 *  同属系统过程信息，也保持这套无边框的轻量折叠样式。 */
function usesLightweightMetaStyle(kind: string | undefined): boolean {
  return kind === 'command-output' || kind === 'meta' || kind === 'recap' || kind === 'compact' || kind === 'task-notification' || kind === 'cancelled'
}

function lightweightMetaIcon(kind: string | undefined) {
  if (kind === 'task-notification') return IconBell
  if (kind === 'cancelled') return IconStop
  return kind === 'command-output' ? IconTerminal : IconInfo
}

// 该消息的 metaKind 是否以等宽 <pre> 呈现（undefined-safe 包装，便于模板调用）。
function metaIsPre(m: Msg): boolean {
  return !!m.metaKind && metaKindIsPre(m.metaKind)
}
// metaKind 块里每个文本块的渲染：command-output / 通知类去壳 + ANSI 后以等宽
// <pre> 原样呈现；compact / meta 本身是 markdown，走常规 renderText。
function metaBlockHtml(kind: string | undefined, text: string): string {
  if (kind && metaKindIsPre(kind)) return cleanMetaText(text)
  return renderText(text)
}
// 把 metaKind 正文解析成 key/value 字段供模板格式化渲染：先试通用 <tag>value</tag>
// 结构（任务通知），再试 teammate-message 结构（多 agent 协作消息）。都不匹配
// （命令输出等纯文本）返回 null，交给 <pre> / markdown 分支。
function metaFieldsOf(text: string): MetaField[] | null {
  return parseMetaFields(text) ?? parseTeammateMessage(text)
}

const stats = computed(() => {
  if (isPiFamily(props.agent) && props.piStats) {
    return { u: props.piStats.user, a: props.piStats.assistant }
  }
  const u = props.messages.filter(
    (m) =>
      effectiveRole(m) === 'user' &&
      !m.metaKind &&
      !isToolOnly(m) &&
      !isCaveatOnlyMsg(m) &&
      !isAskUserQuestionInstructionOnlyMsg(m) &&
      !systemEventLabel(m),
  ).length
  const a = props.messages.filter((m) => effectiveRole(m) === 'assistant').length
  return { u, a }
})

const lightboxVisible = ref(false)
const lightboxImgs = ref<string[]>([])
const lightboxIndex = ref(0)
const failedImagePaths = ref(new Set<string>())
// 同一条消息的多张图片整组进灯箱，点哪张就从哪张开始，可左右翻看。
function openLightbox(imgs: string[], index = 0) {
  lightboxImgs.value = imgs
  lightboxIndex.value = index
  lightboxVisible.value = true
}

const markdownVideoPosterCache = new Map<string, Promise<string | null>>()
const MARKDOWN_VIDEO_POSTER_CACHE_MAX = 64

function captureMarkdownVideoPoster(source: string): Promise<string | null> {
  return new Promise((resolve) => {
    const probe = document.createElement('video')
    probe.crossOrigin = 'anonymous'
    probe.muted = true
    probe.playsInline = true
    probe.preload = 'auto'

    const finish = (poster: string | null) => {
      probe.removeAttribute('src')
      probe.load()
      resolve(poster)
    }
    const capture = () => {
      if (!Number.isFinite(probe.duration) || probe.duration <= 0 || !probe.videoWidth || !probe.videoHeight) {
        finish(null)
        return
      }
      const target = Math.min(1, Math.max(0.1, probe.duration * 0.1), Math.max(0, probe.duration - 0.01))
      const extractFrame = () => {
        try {
          const scale = Math.min(1, 640 / probe.videoWidth)
          const canvas = document.createElement('canvas')
          canvas.width = Math.round(probe.videoWidth * scale)
          canvas.height = Math.round(probe.videoHeight * scale)
          const context = canvas.getContext('2d')
          if (!context) {
            finish(null)
            return
          }
          context.drawImage(probe, 0, 0, canvas.width, canvas.height)
          finish(canvas.toDataURL('image/jpeg', 0.82))
        } catch {
          finish(null)
        }
      }
      if (target > 0) {
        probe.addEventListener('seeked', extractFrame, { once: true })
        probe.currentTime = target
      } else {
        extractFrame()
      }
    }

    probe.addEventListener('loadedmetadata', capture, { once: true })
    probe.addEventListener('error', () => finish(null), { once: true })
    probe.src = source
    probe.load()
  })
}

function markdownVideoPoster(source: string): Promise<string | null> {
  const cached = markdownVideoPosterCache.get(source)
  if (cached) return cached
  const poster = captureMarkdownVideoPoster(source)
  markdownVideoPosterCache.set(source, poster)
  if (markdownVideoPosterCache.size > MARKDOWN_VIDEO_POSTER_CACHE_MAX) {
    const oldest = markdownVideoPosterCache.keys().next().value
    if (oldest) markdownVideoPosterCache.delete(oldest)
  }
  return poster
}

function decorateMarkdownVideoPosters(el: HTMLElement) {
  for (const video of el.querySelectorAll<HTMLVideoElement>('video.md-video')) {
    if (video.poster) continue
    const source = video.currentSrc || video.src
    if (!source) continue
    void markdownVideoPoster(source).then((poster) => {
      if (poster && video.isConnected && !video.poster) video.poster = poster
    })
  }
}

const richHtmlImageClickHandlers = new WeakMap<HTMLElement, (event: MouseEvent) => void>()

function bindRichHtmlImageLightbox(el: HTMLElement) {
  if (richHtmlImageClickHandlers.has(el)) return
  const handler = (event: MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const image = target.closest<HTMLImageElement>('img.md-image')
    if (!image || !el.contains(image)) return
    const images = Array.from(el.querySelectorAll<HTMLImageElement>('img.md-image'))
    const urls = images.map((item) => item.currentSrc || item.src).filter(Boolean)
    const index = images.indexOf(image)
    if (!urls.length || index < 0) return
    openLightbox(urls, index)
  }
  el.addEventListener('click', handler)
  richHtmlImageClickHandlers.set(el, handler)
}

function unbindRichHtmlImageLightbox(el: HTMLElement) {
  const handler = richHtmlImageClickHandlers.get(el)
  if (!handler) return
  el.removeEventListener('click', handler)
  richHtmlImageClickHandlers.delete(el)
}

const scrollEl = ref<HTMLElement>()
const vlistEl = ref<HTMLElement>()

// ============================ 虚拟滚动 ============================
// 长会话（几千条）以前一次性把所有 .msg-row 挂进 DOM（几万节点）+ 首屏同步跑满 markdown /
// Shiki / mermaid → 打开卡、滚动卡。改用 @tanstack/vue-virtual：只挂「可见窗口 + overscan
// 缓冲」的行,行高用 measureElement（ResizeObserver）动态测量 —— 代码高亮/图片/mermaid 异步
// 撑高后自动重测、自动校正滚动位置,正是「快速滚动不留大片空白」的关键。
//
// scrollMargin：列表并非贴着滚动容器顶端（.chat-scroll 有 28px padding-top）,把这段偏移告诉
// 虚拟器,scrollToIndex 才对得准。挂载后量一次。
const listScrollMargin = ref(0)
// 小会话的全部行留在普通文档流中。此时虚拟化的「估算高度 → 实测高度」只有成本，图片、视频和
// Mermaid 完成异步布局时还会改写累计偏移，造成从底部开始阅读时跳位。长会话才需要它来控制 DOM 数量。
//
// 判定同时看条数和正文体积（见 renderLimits.ts）：只看条数会漏掉「20 条 × 每条 500 KB」
// 这类会话 —— 条数远没到 80，DOM 却一样会被撑爆。
const displayList = computed(() => {
  const rows: ChatDisplayRow[] = []
  for (let index = 0; index < props.messages.length;) {
    const message = props.messages[index]
    if (readThinkingVisible.value && isThinkingDisplayMessage(message)) {
      const hidden = isHidden(message, index)
      let end = index
      const sourceIndices: number[] = []
      const thinkingSourceIndices: number[] = []
      const steps: ThinkingStep[] = []
      while (end < props.messages.length) {
        const nextMessage = props.messages[end]
        if (isThinkingDisplayMessage(nextMessage) && isHidden(nextMessage, end) === hidden) {
          sourceIndices.push(end)
          thinkingSourceIndices.push(end)
          nextMessage.blocks.forEach((block, blockIndex) => {
            if (block.kind === 'thinking') steps.push({ block, messageIndex: end, blockIndex })
          })
          end += 1
          continue
        }
        if (isHiddenToolOnlyMessage(nextMessage)) {
          sourceIndices.push(end)
          end += 1
          continue
        }
        break
      }
      if (steps.length > 1) {
        rows.push({
          kind: 'thinking-group',
          key: `thinking:${message.uuid ?? index}`,
          sourceIndex: index,
          sourceIndices,
          thinkingSourceIndices,
          steps,
          hidden,
        })
        index = end
      } else {
        rows.push({
          kind: 'message',
          key: message.uuid ?? `message:${index}`,
          sourceIndex: index,
          sourceIndices: [index],
        })
        index += 1
      }
      continue
    }
    rows.push({
      kind: 'message',
      key: message.uuid ?? `message:${index}`,
      sourceIndex: index,
      sourceIndices: [index],
    })
    index += 1
  }
  const sourceToDisplayIndex = Array<number>(props.messages.length)
  rows.forEach((row, displayIndex) => {
    row.sourceIndices.forEach((sourceIndex) => { sourceToDisplayIndex[sourceIndex] = displayIndex })
  })
  return { rows, sourceToDisplayIndex }
})
const displayRows = computed(() => displayList.value.rows)
function displayIndexForSource(sourceIndex: number): number {
  return displayList.value.sourceToDisplayIndex[sourceIndex] ?? sourceIndex
}

const shouldVirtualize = computed(() => shouldVirtualizeMessages(props.messages))
function measureListMargin() {
  const s = scrollEl.value
  const v = vlistEl.value
  if (!s || !v) return
  listScrollMargin.value = v.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop
}

const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: displayRows.value.length,
    enabled: shouldVirtualize.value,
    getScrollElement: () => scrollEl.value ?? null,
    // 粗估行高（未测量的行用它撑起滚动条几何）；测到真高后自动替换。取接近真实均值,减少大跳
    // 滚动时估算与实际的落差 —— 落差大 → 已测区间修正累积高度 → 滚动位置跳动 + 视口留缝。
    // 实测本类会话约 40% 消息被 v-show 隐藏(0 高),含 0 的均值≈110,故取 110 而非视觉行高。
    estimateSize: () => 110,
    // overscan：视口上下各多渲染的行数 —— 缓冲区,快速滚动时先垫住,避免白板。给大一点。
    overscan: 20,
    getItemKey: (i: number) => displayRows.value[i]?.key ?? i,
    scrollMargin: listScrollMargin.value,
    // ⚠️ 用 offsetHeight，不要用 getBoundingClientRect().height。本 app 的 body 有 CSS zoom(≈0.9)：
    // gBCR 返回的是**视觉坐标**(已 ×0.9)，而虚拟器定位用的 translateY / scrollTop / scrollHeight 都在
    // **布局坐标**。用 gBCR 会让每行高度被低估 ~10% → 行与行按 0.9 倍间距铺 → 整列消息逐行重叠 ~10%
    // (用户看到「消息错位」)。offsetHeight 是布局坐标、且本就是整数(无小数抖动,不会触发 RO 死循环)，
    // 两个问题一起解决。
    measureElement: (el: Element) => (el as HTMLElement).offsetHeight,
  })),
)
const renderedRows = computed(() => {
  if (shouldVirtualize.value) {
    return rowVirtualizer.value.getVirtualItems().map((row) => ({
      ...row,
      index: displayRows.value[row.index]?.sourceIndex ?? row.index,
      displayIndex: row.index,
    }))
  }
  return displayRows.value.map((row, displayIndex) => ({ index: row.sourceIndex, displayIndex, start: 0 }))
})
const totalSize = computed(() => rowVirtualizer.value.getTotalSize())
// 每个可见行绑到它,TanStack 用 data-index 认领并挂 ResizeObserver 动态测高。
function measureRow(el: unknown) {
  if (shouldVirtualize.value && el instanceof Element) rowVirtualizer.value.measureElement(el)
}

// 自定义 rAF 平滑滚动：原生 behavior:'smooth' 在长会话里会随距离把动画拉长，
// 每帧又触发大段 reflow，所以 420 条消息时就会卡。这里用固定时长 + ease-out，
// 并在用户滚动/再次点击时打断。
let scrollRAF = 0
let pinRAF = 0
function cancelScroll() {
  if (scrollRAF) {
    cancelAnimationFrame(scrollRAF)
    scrollRAF = 0
  }
  if (pinRAF) {
    cancelAnimationFrame(pinRAF)
    pinRAF = 0
  }
}

// live GUI chat 专用：把视口「钉」在底部一小段时间。进入会话（预载历史）/ 新消息
// 到达后，代码高亮 / DiffBlock / 图片会异步把内容撑高 —— 单次 scrollToBottom 会
// 因为 scrollHeight 还在涨而停在半路。这里每帧重读 scrollHeight 跳到底，持续 ms 毫秒，
// 直到高度稳定。用户一旦主动滚动（wheel/touch）立即放手，绝不和用户抢滚动条。
function pinToBottomFor(ms: number) {
  const el = scrollEl.value
  if (!el) return
  cancelScroll()
  const until = performance.now() + ms
  const release = () => {
    cancelScroll()
    el.removeEventListener('wheel', release)
    el.removeEventListener('touchmove', release)
  }
  const stick = () => {
    const e = scrollEl.value
    if (!e) {
      pinRAF = 0
      return
    }
    e.scrollTop = e.scrollHeight
    if (performance.now() < until) {
      pinRAF = requestAnimationFrame(stick)
    } else {
      pinRAF = 0
      el.removeEventListener('wheel', release)
      el.removeEventListener('touchmove', release)
    }
  }
  el.addEventListener('wheel', release, { passive: true, once: true })
  el.addEventListener('touchmove', release, { passive: true, once: true })
  pinRAF = requestAnimationFrame(stick)
}
function smoothScrollTo(target: number) {
  const el = scrollEl.value
  if (!el) return
  cancelScroll()
  const start = el.scrollTop
  const dest = Math.max(0, Math.min(target, el.scrollHeight - el.clientHeight))
  const dist = dest - start
  if (Math.abs(dist) < 2) {
    el.scrollTop = dest
    return
  }
  // 距离越长动画稍微拉长一点，但封顶 360ms，避免长会话拖沓
  const duration = Math.min(360, 180 + Math.abs(dist) * 0.05)
  const t0 = performance.now()
  // easeOutCubic
  const ease = (p: number) => 1 - Math.pow(1 - p, 3)
  const step = (now: number) => {
    const p = Math.min(1, (now - t0) / duration)
    el.scrollTop = start + dist * ease(p)
    if (p < 1) {
      scrollRAF = requestAnimationFrame(step)
    } else {
      scrollRAF = 0
    }
  }
  // 用户主动滚动则中断
  const onUserScroll = () => {
    cancelScroll()
    el.removeEventListener('wheel', onUserScroll)
    el.removeEventListener('touchmove', onUserScroll)
  }
  el.addEventListener('wheel', onUserScroll, { passive: true, once: true })
  el.addEventListener('touchmove', onUserScroll, { passive: true, once: true })
  scrollRAF = requestAnimationFrame(step)
}
function scrollToTop() {
  smoothScrollTo(0)
}
function scrollToBottom() {
  if (props.liveSession) {
    // 直播：列表底部还挂着「流式行 / 运行状态行」等非虚拟项,按 scrollHeight 贴底才包含它们。
    pinToBottomFor(300)
    return
  }
  if (!shouldVirtualize.value) {
    const el = scrollEl.value
    if (el) el.scrollTop = el.scrollHeight
    return
  }
  // 只读：末行高度多为估算,直接 scrollHeight 会落不到真底 —— 交给虚拟器逐帧测量对齐到末行。
  const n = displayRows.value.length
  if (n > 0) rowVirtualizer.value.scrollToIndex(n - 1, { align: 'end' })
}

// 跳转到某条消息：滚到对应 .msg-row，触发一次 .msg-flash 闪烁动画。
// 全局搜索点击命中后被 App.vue 通过 defineExpose 调用。idx 与 uuid 双兜底
// —— uuid 在场用 uuid 找（更稳，能扛重排），否则按 data-msg-idx 找。
//
// 长会话的滚动「不准」问题：
//   1) chatMsgs 被赋值后，巨型 v-for 要一两帧才把 .msg-row 真正挂上 DOM；
//   2) 挂上之后，里头的代码高亮 / DiffBlock / 图片还会异步把内容塞进去，
//      命中行的 offsetTop 会继续往下推。
// 应对：先「等 row 出现」最多 ~500ms；找到之后启动一个 rAF 循环，每帧重读
// offsetTop 让滚动追上后涨的高度；动画窗口（~360ms）结束后再校准 ~1.2s。
// 任何 wheel / pointerdown / keydown 都立即让位，绝不和用户抢滚动条。
const flashIdx = ref<number | null>(null)
let flashTimer = 0
let flashStickCleanup: (() => void) | null = null
function cancelFlashStick() {
  flashStickCleanup?.()
}
function flashMessage(idx: number, uuid?: string) {
  const sa = scrollEl.value
  if (!sa) return
  // uuid 优先（能扛重排）；否则按下标。定位到 messages 里的真实下标交给虚拟器。
  let realIdx = idx
  if (uuid) {
    const found = props.messages.findIndex((m) => m.uuid === uuid)
    if (found >= 0) realIdx = found
  }
  if (realIdx < 0 || realIdx >= props.messages.length) return
  const displayIdx = displayIndexForSource(realIdx)

  cancelFlashStick()
  cancelScroll()

  // 短会话关闭虚拟化，虚拟器的 scrollToIndex 在 enabled=false 时不会改变滚动位置；
  // 这类会话直接滚动已挂载的消息行。长会话继续交给虚拟器处理窗口外的行。
  const scrollTarget = () => {
    if (shouldVirtualize.value) {
      rowVirtualizer.value.scrollToIndex(displayIdx, { align: 'center' })
      return
    }
    const row = innerEl.value?.querySelector<HTMLElement>(
      `.msg-vrow[data-index="${displayIdx}"]`,
    )
    row?.scrollIntoView({ block: 'center', behavior: 'auto' })
  }
  scrollTarget()
  let userBailed = false
  const onUserInput = () => {
    userBailed = true
  }
  sa.addEventListener('wheel', onUserInput, { passive: true })
  sa.addEventListener('pointerdown', onUserInput, { passive: true })
  sa.addEventListener('keydown', onUserInput)
  const t0 = performance.now()
  let raf = 0
  const tick = () => {
    if (userBailed || performance.now() - t0 > 1200) return cleanup()
    scrollTarget()
    raf = requestAnimationFrame(tick)
  }
  const cleanup = () => {
    if (raf) cancelAnimationFrame(raf)
    sa.removeEventListener('wheel', onUserInput)
    sa.removeEventListener('pointerdown', onUserInput)
    sa.removeEventListener('keydown', onUserInput)
    flashStickCleanup = null
  }
  flashStickCleanup = cleanup
  raf = requestAnimationFrame(tick)

  // 闪烁：先清状态,下一帧再写,确保 CSS 动画从头跑。
  flashIdx.value = null
  requestAnimationFrame(() => {
    flashIdx.value = realIdx
    window.clearTimeout(flashTimer)
    flashTimer = window.setTimeout(() => {
      flashIdx.value = null
    }, 1400)
  })
}
// ============================ Live tail: 自动跟随 + "N 条新" pill ============================
//
// 设计：当后端 emit session:append 后，App.vue 把新 Msg 推进 messages，
// 然后调 onLiveAppend(n) 让本组件决定怎么回应：
//   - 用户当前接近底部（100px 以内）→ 自动平滑滚到底，pill 不出现；
//   - 否则 → 在 pill 上累加 N，用户点 pill 才滚到底。
//
// 切换会话 / 关闭后重新打开同一会话时，watch(session.path) 把 newCount 归零，
// 避免把上一条会话的"未读"带到下一条。
const newCount = ref(0)
// 100px 阈值：比 atBottom 用的 8px 宽松得多，鼓励"贴着底"的常态自动跟随。
const FOLLOW_THRESHOLD = 100
function isNearBottom(): boolean {
  const el = scrollEl.value
  if (!el) return true
  return el.scrollTop + el.clientHeight >= el.scrollHeight - FOLLOW_THRESHOLD
}

function onLiveAppend(addedCount: number) {
  if (addedCount <= 0) return
  if (isNearBottom()) {
    // 等新行布局完成再滚 —— 否则 scrollHeight 还是旧值。
    requestAnimationFrame(() => {
      scrollToBottom()
      newCount.value = 0
    })
  } else {
    newCount.value += addedCount
  }
}

function jumpToNewest() {
  newCount.value = 0
  scrollToBottom()
}

// 切换到不同会话 → 清掉"未读"计数。
watch(
  () => props.session?.path,
  () => {
    newCount.value = 0
  },
)

defineExpose({ flashMessage, onLiveAppend })

// 到顶 / 到底时分别隐藏对应方向的 FAB，留一点 8px 阈值避免抖动
const atTop = ref(true)
const atBottom = ref(true)
function updateEdges() {
  const el = scrollEl.value
  if (!el) return
  atTop.value = el.scrollTop <= 8
  atBottom.value = el.scrollTop + el.clientHeight >= el.scrollHeight - 8
  if (atBottom.value && newCount.value > 0) {
    newCount.value = 0
  }
}
let rafEdge = 0
let pendingPiPrependAnchor: string | null = null
let pendingPiPrependCount: number | null = null
function capturePiPrependAnchor() {
  const firstVisible = rowVirtualizer.value.getVirtualItems()[0]
  const visibleRow = displayRows.value[firstVisible?.index ?? 0]
  pendingPiPrependAnchor = props.messages[visibleRow?.sourceIndex ?? 0]?.uuid ?? null
  pendingPiPrependCount = props.messages.length
}
watch(
  () => props.piLoadingOlder,
  (loading) => {
    if (loading && isPiFamily(props.agent) && !pendingPiPrependAnchor) capturePiPrependAnchor()
    if (!loading && pendingPiPrependAnchor) {
      const messageCount = pendingPiPrependCount
      nextTick(() => {
        if (messageCount === props.messages.length) {
          pendingPiPrependAnchor = null
          pendingPiPrependCount = null
        }
      })
    }
  },
)
function onScroll() {
  if (rafEdge) return
  rafEdge = requestAnimationFrame(() => {
    rafEdge = 0
    updateEdges()
    const scroll = scrollEl.value
    if (
      isPiFamily(props.agent) && props.piHasOlder && !props.piLoadingOlder &&
      scroll && scroll.scrollTop <= 320
    ) {
      capturePiPrependAnchor()
      emit('loadPiOlder')
    }
    if (search.value) markVisibleSearch(false)
    refreshRailActive()
  })
}

// ---- 左侧导轨的滚动 spy：算出「屏幕中部是哪一轮用户提问」→ ChatRail 高亮 ----
// 优先用虚拟器当前挂载行的真实屏幕坐标。长会话中，大量窗口外行还只是 estimateSize，
// 直接拿虚拟偏移会漂移；真实 DOM 的中心点能让 61 条导轨窗口持续跟住视口。
const railActiveIndex = ref<number | null>(null)
function refreshRailActive() {
  if (!railReady.value) return
  const el = scrollEl.value
  if (!el) return
  const entries = promptEntries.value
  if (!entries.length) {
    railActiveIndex.value = null
    return
  }

  const scrollRect = el.getBoundingClientRect()
  const screenCenter = scrollRect.top + scrollRect.height / 2
  let visibleCurrent: number | null = null
  let visibleDistance = Number.POSITIVE_INFINITY
  for (const row of el.querySelectorAll<HTMLElement>('.msg-vrow[data-index]')) {
    const displayIndex = Number(row.dataset.index)
    const displayRow = displayRows.value[displayIndex]
    if (!displayRow || displayRow.kind !== 'message' || !promptIndexSet.value.has(displayRow.sourceIndex)) continue
    const index = displayRow.sourceIndex
    const rect = row.getBoundingClientRect()
    if (rect.height === 0) continue
    const distance = Math.abs(rect.top + rect.height / 2 - screenCenter)
    if (distance < visibleDistance) {
      visibleDistance = distance
      visibleCurrent = index
    }
  }
  if (visibleCurrent !== null) {
    railActiveIndex.value = visibleCurrent
    return
  }

  // 极短暂的虚拟列表换窗期间，中心附近可能尚未挂出 DOM；此时回退到虚拟偏移，
  // 让导轨不闪空，下一帧真实行挂载后会立刻覆盖这个近似值。
  // start 本就含 scrollMargin（虚拟器把 margin 加进首行 start）。取视口中线，
  // 导轨窗口会随滚动实时围绕这条用户消息重心排布。
  const line = el.scrollTop + el.clientHeight / 2 + listScrollMargin.value
  let cur: number | null = null
  let closestDistance = Number.POSITIVE_INFINITY
  for (const p of entries) {
    const off = rowVirtualizer.value.getOffsetForIndex(displayIndexForSource(p.idx), 'start')
    if (off == null) continue
    const distance = Math.abs(off[0] - line)
    if (distance < closestDistance) {
      closestDistance = distance
      cur = p.idx
    }
    // offsets 单调递增；第一个越过中线的条目与前一个条目二选一后即可停止。
    if (off[0] >= line) break
  }
  railActiveIndex.value = cur ?? entries[0].idx
}
// 悬浮 tip：事件委托挂在滚动容器上（v-html 动态节点挂不上指令）。两类目标共用：
// 命令 token（.cmd-name，描述来自 data-cmd-desc）与文件引用（.file-ref，固定提示「打开文件」）。
// 只在「进入新目标」时触发，避免在同一元素内移动反复重置延时。
let cmdHoverEl: HTMLElement | null = null
function onCmdOver(e: MouseEvent) {
  const el = (e.target as HTMLElement)?.closest?.(
    '.cmd-name[data-cmd-desc], .file-ref[data-file-ref], .inline-file-mention[data-file-ref]',
  ) as HTMLElement | null
  if (el === cmdHoverEl) return
  cmdHoverEl = el
  if (!el) {
    hideTooltip()
    return
  }
  showTooltipFor(el, el.dataset.cmdDesc != null ? el.dataset.cmdDesc || '' : t('chat.file.open'))
}
function onCmdLeave() {
  cmdHoverEl = null
  hideTooltip()
}

// 文件引用 code（形如 a/b.ts:12，见 format.ts 的 .file-ref）点击：在外部编辑器打开。
// 相对 / 部分路径按会话 cwd 解析；末尾 :行[:列] 拆出来传给后端 —— 装了支持跳行的编辑器就跳到该行。
function onContentClick(e: MouseEvent) {
  const el = (e.target as HTMLElement)?.closest?.('.file-ref[data-file-ref], .inline-file-mention[data-file-ref]') as HTMLElement | null
  if (!el) return
  const raw = el.dataset.fileRef || ''
  if (!raw) return
  e.preventDefault()
  const { path, line, col } = parseFileRef(raw)
  void openPathExternal(path, props.cwd || props.session?.cwd, line, col).catch((err) => {
    console.warn('[chat] open file ref failed:', err)
  })
}
onMounted(() => {
  document.addEventListener('keydown', onGuiEscape, true)
  scrollEl.value?.addEventListener('scroll', onScroll, { passive: true })
  scrollEl.value?.addEventListener('mouseover', onCmdOver)
  scrollEl.value?.addEventListener('mouseleave', onCmdLeave)
  scrollEl.value?.addEventListener('click', onContentClick)
  // 内容渲染完再算一次（长消息列表挂载后 scrollHeight 才稳定）
  requestAnimationFrame(updateEdges)
})
onUnmounted(() => {
  document.removeEventListener('keydown', onGuiEscape, true)
  scrollEl.value?.removeEventListener('scroll', onScroll)
  scrollEl.value?.removeEventListener('mouseover', onCmdOver)
  scrollEl.value?.removeEventListener('mouseleave', onCmdLeave)
  scrollEl.value?.removeEventListener('click', onContentClick)
  if (rafEdge) cancelAnimationFrame(rafEdge)
  cancelScroll()
  cancelFlashStick()
  window.clearTimeout(flashTimer)
})

// ============================ 顶栏功能：折叠工具 / 搜索 ============================

const innerEl = ref<HTMLElement>()

// Markdown 以 HTML 字符串写入虚拟列表的消息行。把 Mermaid / KaTeX / Shiki 的装饰
// 绑定到该 HTML 容器的 Vue 生命周期：消息行重新挂载或 tab 替换内容时，当前节点直接
// 完成渲染；滚动事件不再参与富内容处理。
function decorateRichHtml(el: HTMLElement) {
  decorateMarkdownVideoPosters(el)
  void renderAllMermaid(el)
  renderAllMath(el)
  void highlightAllCodeBlocks(el)
  decorateCodeBlocks(el)
}
const vRichHtml = {
  mounted(el: HTMLElement, binding: DirectiveBinding<string>) {
    el.innerHTML = binding.value
    bindRichHtmlImageLightbox(el)
    decorateRichHtml(el)
  },
  updated(el: HTMLElement, binding: DirectiveBinding<string>) {
    if (binding.value === binding.oldValue) return
    el.innerHTML = binding.value
    decorateRichHtml(el)
  },
  unmounted(el: HTMLElement) {
    unbindRichHtmlImageLightbox(el)
  },
}

// ---- 折叠状态持久化（虚拟滚动友好）
//
// 虚拟滚动会卸载并重建 DOM 行，原生 <details open> 状态随之丢失。
// 用一个 reactive Set 保存哪些 details 被用户手动打开过（key = "msgIdx-blockIdx"），
// 模板用 :open + @toggle 双向同步。一键折叠/展开时 clear / fill 整个 Set。
const openDetails = reactive(new Set<string>())
const explicitDetails = reactive(new Set<string>())

function detailKey(mi: number | string, bi: number, suffix?: string): string {
  return suffix ? `${mi}-${bi}-${suffix}` : `${mi}-${bi}`
}
function isDetailOpen(mi: number | string, bi: number, suffix?: string): boolean | undefined {
  const key = detailKey(mi, bi, suffix)
  return openDetails.has(key) ? true : explicitDetails.has(key) ? false : undefined
}
function onDetailToggle(mi: number | string, bi: number, ev: Event, suffix?: string) {
  const el = ev.target as HTMLDetailsElement
  const key = detailKey(mi, bi, suffix)
  explicitDetails.add(key)
  if (el.open) openDetails.add(key)
  else openDetails.delete(key)
}
function onResultToggle(mi: number, bi: number, open: boolean) {
  const key = detailKey(mi, bi, 'r')
  explicitDetails.add(key)
  if (open) openDetails.add(key)
  else openDetails.delete(key)
}

function sweepDetails(open: boolean) {
  if (open) {
    for (let mi = 0; mi < props.messages.length; mi++) {
      const m = props.messages[mi]
      if (m.metaKind) openDetails.add(detailKey(mi, -1))
      for (let bi = 0; bi < m.blocks.length; bi++) {
        const b = m.blocks[bi]
        if ((b.kind === 'thinking' && readThinkingVisible.value) || b.kind === 'tool_use') {
          openDetails.add(detailKey(mi, bi))
          openDetails.add(detailKey(mi, bi, 'r'))
        }
        if (b.kind === 'tool_result') {
          openDetails.add(detailKey(mi, bi, 'r'))
        }
      }
      for (const entry of displayBlocks(m, mi)) {
        if (entry.kind === 'thinking-group') {
          openDetails.add(detailKey(m.uuid ?? mi, entry.blockIndex, 'thinking-group'))
        }
      }
    }
    for (const row of displayRows.value) {
      if (row.kind === 'thinking-group') openDetails.add(detailKey(row.key, -1))
    }
  } else {
    openDetails.clear()
    explicitDetails.clear()
  }
}
watch(toolsCollapsed, (v) => sweepDetails(!v))

// ---- 消息内搜索：DOM walker 把匹配文本包成 <mark class="search-hit">
//
// 不修改渲染管线（renderText 走 v-html），而是渲染完之后再扫一遍 DOM，
// 把所有匹配的纯文本节点替换成带 <mark> 的片段。然后维护一组 mark 元素
// 让 ↑/↓ 按钮 / Enter 键能在它们之间跳转。messages / search 变化时整体重做。

let marks: HTMLElement[] = []
let searchDebounce = 0

function unmarkAll() {
  const root = innerEl.value
  if (!root) return
  const list = root.querySelectorAll<HTMLElement>('mark.search-hit')
  list.forEach((m) => {
    const parent = m.parentNode
    if (!parent) return
    parent.replaceChild(document.createTextNode(m.textContent ?? ''), m)
    parent.normalize()
  })
  marks = []
}

// ---- 数据驱动搜索（虚拟滚动版）----
// 旧实现遍历整棵 DOM 打 <mark> 计数,但虚拟滚动下 DOM 里只有可见行 —— 搜不到窗口外的消息。
// 改为：命中「计数 / 定位」在 messages 数据上算（覆盖全部消息,含未挂载的）；DOM 打标只对
// 当前可见行做（滚到哪标到哪）。粒度为「消息级」：searchCount = 命中的消息条数,上一条/下一条
// 在命中消息间跳转,滚到该消息后再在其行内高亮、并把首个 mark 设为 current。
let searchHits: number[] = [] // 命中的 message 下标（升序）

function scopePasses(scope: string, filter: string): boolean {
  if (filter === 'all') return true
  if (filter === 'user') return scope === 'user'
  if (filter === 'agent') return scope === 'assistant' || scope === 'tools-edit'
  if (filter === 'tools') return scope === 'tools-other'
  return true
}
// 一条消息里各可搜片段的 (scope, text) —— 与模板给 DOM 打的 data-search-scope 对齐。
function messageSegments(m: Msg): { scope: string; text: string }[] {
  const rscope = rowScope(m)
  const segs: { scope: string; text: string }[] = []
  for (const b of m.blocks) {
    if (b.kind === 'thinking' && !readThinkingVisible.value) continue
    if (b.kind === 'tool_use') {
      const attached = attachedResultFor(b)
      if (!shouldShowToolUse(b)) {
        // 文件变更卡独立保留、tool_use 本身隐藏时，搜索仍应能找到文件路径和结果。
        if (attached?.text) segs.push({ scope: 'tools-edit', text: attached.text })
        if (attached?.filePath) segs.push({ scope: 'tools-edit', text: attached.filePath })
        continue
      }
      const r = inlinedResultFor(b) ?? attached
      const s = r && isFileChangeResult(r) ? 'tools-edit' : toolUseScope(b)
      segs.push({ scope: s, text: `${b.toolName ?? ''} ${b.toolInput ?? ''}` })
      if (r?.text) segs.push({ scope: s, text: r.text })
      if (r?.filePath) segs.push({ scope: s, text: r.filePath })
    } else if (b.kind === 'tool_result') {
      // AskUserQuestion 的协议回执已经并入 Claude 的提问卡；不再让隐藏的
      // user/tool_result 行单独制造一个搜索命中。
      if (shouldShowToolResult(b)) {
        segs.push({ scope: isToolOnly(m) ? 'tools-edit' : rscope, text: b.text ?? '' })
      }
    } else if (b.text) {
      segs.push({ scope: rscope, text: b.text })
    }
    if (b.filePath) segs.push({ scope: rscope, text: b.filePath })
  }
  return segs
}
function computeSearchHits() {
  const q = search.value.trim().toLowerCase()
  if (!q) {
    searchHits = []
    searchCount.value = 0
    searchIndex.value = 0
    return
  }
  const filter = searchScope.value
  const hits: number[] = []
  for (let i = 0; i < props.messages.length; i++) {
    const m = props.messages[i]
    if (!rowHasContent(m)) continue
    if (isHidden(m, i) && !showHidden.value) continue // 隐藏行 = display:none,不参与搜索（与旧行为一致）
    for (const seg of messageSegments(m)) {
      if (scopePasses(seg.scope, filter) && seg.text.toLowerCase().includes(q)) {
        hits.push(i)
        break
      }
    }
  }
  searchHits = hits
  searchCount.value = hits.length
  searchIndex.value = hits.length ? Math.min(searchIndex.value || 1, hits.length) : 0
}

// 对当前挂载的可见行打 <mark>（不改计数 / 当前项）。滚动进新行时由 onScroll 调用。
function markVisibleSearch(scroll = true) {
  unmarkAll()
  const root = innerEl.value
  const q = search.value.trim()
  if (!q || !root) return
  const lower = q.toLowerCase()
  const filter = searchScope.value
  const scopeOk = (parent: HTMLElement): boolean => {
    if (filter === 'all') return true
    const node = parent.closest<HTMLElement>('[data-search-scope]')
    const scope = node?.dataset.searchScope ?? null
    return scopePasses(scope ?? '', filter)
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const txt = node.textContent
      if (!txt || !txt.toLowerCase().includes(lower)) return NodeFilter.FILTER_REJECT
      const parent = (node as Text).parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      const tag = parent.tagName
      if (tag === 'SCRIPT' || tag === 'STYLE') return NodeFilter.FILTER_REJECT
      if (!scopeOk(parent)) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  const targets: Text[] = []
  let n: Node | null
  while ((n = walker.nextNode())) targets.push(n as Text)
  const collected: HTMLElement[] = []
  for (const text of targets) {
    const s = text.data
    const lowerS = s.toLowerCase()
    const frag = document.createDocumentFragment()
    let cur = 0
    let idx = lowerS.indexOf(lower, cur)
    while (idx >= 0) {
      if (idx > cur) frag.appendChild(document.createTextNode(s.slice(cur, idx)))
      const mark = document.createElement('mark')
      mark.className = 'search-hit'
      mark.textContent = s.slice(idx, idx + lower.length)
      frag.appendChild(mark)
      collected.push(mark)
      cur = idx + lower.length
      idx = lowerS.indexOf(lower, cur)
    }
    if (cur < s.length) frag.appendChild(document.createTextNode(s.slice(cur)))
    text.parentNode?.replaceChild(frag, text)
  }
  marks = collected
  applyCurrentClass(scroll)
}

function currentHitMsgIndex(): number | null {
  if (searchIndex.value < 1 || searchIndex.value > searchHits.length) return null
  return searchHits[searchIndex.value - 1]
}
// 把当前命中消息行内的第一个 mark 设为 .current,展开其祖先 details,并滚到视区中部。
function applyCurrentClass(scroll = true) {
  marks.forEach((mk) => mk.classList.remove('current'))
  const mi = currentHitMsgIndex()
  if (mi == null) return
  const displayIndex = displayIndexForSource(mi)
  const row = innerEl.value?.querySelector<HTMLElement>(`.msg-vrow[data-index="${displayIndex}"]`)
  const first = row?.querySelector<HTMLElement>('mark.search-hit')
  if (!first) return
  first.classList.add('current')
  let p: HTMLElement | null = first.parentElement
  while (p) {
    if (p.tagName === 'DETAILS' && !(p as HTMLDetailsElement).open) {
      ;(p as HTMLDetailsElement).open = true
    }
    p = p.parentElement
  }
  if (scroll) first.scrollIntoView({ block: 'center' })
}

// 跳到第 k 个命中消息（1-based,环绕）：虚拟器滚过去,等行挂载后标记 + 高亮当前。
function gotoHit(k: number) {
  if (!searchHits.length) return
  const idx = ((k - 1 + searchHits.length) % searchHits.length) + 1
  searchIndex.value = idx
  const mi = searchHits[idx - 1]
  const displayIndex = displayIndexForSource(mi)
  rowVirtualizer.value.scrollToIndex(displayIndex, { align: 'center' })
  // 用 setTimeout 而非 rAF 轮询等待目标行挂载：窗口被遮挡(visibilityState=hidden)时 rAF 会
  // 被暂停,marking 就永远不跑;Vue 的渲染调度不依赖 rAF,所以 setTimeout 能在隐藏时照常收敛。
  let tries = 0
  const settle = () => {
    const row = innerEl.value?.querySelector(`.msg-vrow[data-index="${displayIndex}"]`)
    if (!row && tries++ < 20) {
      setTimeout(settle, 16)
      return
    }
    markVisibleSearch() // 内部会 applyCurrentClass 高亮当前命中
  }
  setTimeout(settle, 16)
}

// 重新计算命中集并跳到第一个（输入框变更 / 切换范围时）。
function applySearch() {
  computeSearchHits()
  if (searchHits.length) gotoHit(1)
  else unmarkAll()
}

function navigateMatches(dir: 1 | -1) {
  if (searchHits.length === 0) return
  gotoHit(searchIndex.value + dir)
}

watch(search, (query) => {
  if (query && isPiFamily(props.agent) && props.piHasOlder) emit('loadPiAll')
  // 短文本输入会快速变更，debounce 避免每按一键都重写一遍 DOM
  window.clearTimeout(searchDebounce)
  searchDebounce = window.setTimeout(applySearch, 120)
})

// 切换搜索范围时立即重做（不 debounce —— 是离散操作）
watch(searchScope, () => {
  if (search.value) applySearch()
})

watch(readThinkingVisible, () => {
  nextTick(() => {
    if (shouldVirtualize.value) rowVirtualizer.value.measure()
    if (search.value) applySearch()
    refreshRailActive()
  })
})

// 消息变化（切换会话 / 刷新）后重建搜索标记。Markdown 的 Mermaid / KaTeX / Shiki
// 已由每个富文本容器的 mounted / updated 生命周期处理，不能再由这里或滚动回调补扫。
// live GUI chat 自动跟随：必须在「消息变化导致 DOM 撑高之前」判断用户是否贴底，
// 否则新消息一来 scrollHeight 立刻变大、isNearBottom 误判为 false，就再也不跟随了。
// flush:'pre' 的 watcher 在 re-render 前跑，此刻 scrollTop/scrollHeight 还是旧值。
let wasAtBottomBeforeUpdate = true
watch(
  () => props.messages,
  () => {
    if (props.liveSession) wasAtBottomBeforeUpdate = isNearBottom()
  },
)
watch(
  () => props.messages,
  () => {
    nextTick(() => {
      const anchor = pendingPiPrependAnchor
      pendingPiPrependAnchor = null
      pendingPiPrependCount = null
      if (anchor) {
        const index = props.messages.findIndex((message) => message.uuid === anchor)
        if (index >= 0 && shouldVirtualize.value) {
          rowVirtualizer.value.scrollToIndex(displayIndexForSource(index), { align: 'start' })
        }
      }
      refreshRailActive()
      if (search.value) applySearch()
      // 聊天进行中：变化前贴底 → 钉到最新消息（钉一小段，扛住高亮/图片异步撑高）。
      if (props.liveSession && wasAtBottomBeforeUpdate) {
        pinToBottomFor(220)
      }
    })
  },
  { flush: 'post' },
)

// §10.6 流式即时渲染：delta 已在 chatSessions 以 50ms 合并；这里仍即时形成 Markdown，
// 但不把每个不断增长的中间前缀写进定稿消息 LRU，避免长回答积累大量一次性 HTML。
const streamingHtml = computed(() => {
  const lv = props.liveSession?.live
  return lv ? renderTextUncached(lv.text) : ''
})

// §10.6 流式：合并后的预览更新时只贴底一次。异步高亮/图片只会出现在权威消息，仍由
// messages watcher 的 pinToBottomFor 兜住；无需每个流式批次都重启 120ms 的逐帧循环。
watch(
  () => props.liveSession?.live?.text,
  () => {
    if (!props.liveSession?.live) return
    if (isNearBottom()) {
      nextTick(() => {
        // turn 开始或权威消息的 pin 循环若仍在运行，它已经负责贴底，不重复写布局。
        if (pinRAF) return
        const el = scrollEl.value
        if (el) el.scrollTop = el.scrollHeight
      })
    }
  },
)

// 用户发起一轮（turnState idle→running 仅由 sendPrompt 触发）→ **无视当前滚动位置**，
// 强制跳到底部并跟随这一轮的最新消息（用户回显 + agent 回复）。这是聊天的标准行为：
// 发消息总该看到自己刚发的那条 + 随后的回答，哪怕之前滚到了中间。之后若用户手动上滑读
// 历史，isNearBottom() 转 false，message/delta watcher 自动停止跟随、不打扰。
watch(
  () => props.liveSession?.turnState,
  (ts, prev) => {
    if (ts === 'running' && prev !== 'running') {
      wasAtBottomBeforeUpdate = true
      nextTick(() => pinToBottomFor(500))
    }
  },
)

// 权限确认 / 结构化提问不是 messages 的一部分，前面的消息 watcher 不会触发。
// 这类卡片需要用户立即处理，所以一出现就强制带到视野底部。
watch(
  () => {
    const s = props.liveSession
    const permissions = s?.pendingPermissions ?? []
    const questions = s?.pendingQuestions ?? []
    const permTail = permissions.length ? permissions[permissions.length - 1].requestId : ''
    const questionTail = questions.length ? questions[questions.length - 1].requestId : ''
    return `${s?.pendingPermissions.length ?? 0}:${permTail}|${s?.pendingQuestions.length ?? 0}:${questionTail}`
  },
  (key, prev) => {
    if (!props.liveSession || key === prev || key === '0:|0:') return
    newCount.value = 0
    wasAtBottomBeforeUpdate = true
    nextTick(() => pinToBottomFor(700))
  },
  { flush: 'post' },
)

// 会话所属项目 key 迁移（worktree 首个会话落盘 → 合成 key 并入真实项目）时，外层布局会 reflow。
// 虚拟列表缓存的滚动几何随之失效，而它只在真实滚动时重算范围 → getVirtualItems() 变空 → 整列
// 消息渲染空白（用户反馈：codex worktree 首轮空白，要再发一次才出来）。这里在 key 变化后强制
// 重测虚拟器并（在底部时）重新钉底，逼它立刻重算可见行。
watch(
  () => props.liveSession?.projectKey,
  (key, prev) => {
    if (!key || key === prev) return
    nextTick(() => {
      rowVirtualizer.value.measure()
      if (isNearBottom()) pinToBottomFor(300)
    })
  },
)

// 主题切换：mermaid 不能运行时换色，要把已渲染节点 reset 再 redraw。
watch(theme, () => {
  nextTick(() => {
    resetMermaidForTheme(innerEl.value ?? null)
    renderAllMermaid(innerEl.value ?? null)
    rehighlightAllCodeBlocks(innerEl.value ?? null)
  })
})

onMounted(() => {
  setSearchNavigator(navigateMatches)
  document.addEventListener('click', onDocClick)
  nextTick(() => {
    measureListMargin() // 量列表相对滚动容器顶端的偏移,scrollToIndex 才对得准
    scheduleRailReady()
    // live GUI chat：进入时（含入口 3 切换 / 列表续聊的预载历史）钉到底部一会儿，
    // 露出最新上下文 + composer，扛住代码高亮/图片异步撑高。
    if (props.liveSession) {
      wasAtBottomBeforeUpdate = true
      pinToBottomFor(600)
    } else if (isPiFamily(props.agent) && props.piHasOlder) {
      scrollToBottom()
    }
  })
})

// live ChatView 可能复用读模式的实例（同为 <ChatView> 组件），patch-in-place 时
// onMounted 不会重跑 —— 监听 liveSession 由空变有，确保「切换进 chat」也钉到底。
watch(
  () => props.liveSession,
  (ls) => {
    if (ls) {
      wasAtBottomBeforeUpdate = true
      nextTick(() => pinToBottomFor(600))
    }
  },
)
onUnmounted(() => {
  cancelRailReady()
  setSearchNavigator(null)
  window.clearTimeout(searchDebounce)
  window.clearTimeout(finishedTurnTimer)
  unmarkAll()
  document.removeEventListener('click', onDocClick)
})

// 工具栏更多菜单：把低频工具控制收进同一处；导出格式作为二级菜单。
const moreMenuOpen = ref(false)
const moreMenuEl = ref<HTMLElement>()
const moreMenuButtonEl = ref<HTMLButtonElement>()
const exportMenuOpen = ref(false)
function closeMoreMenu(restoreFocus = false) {
  moreMenuOpen.value = false
  exportMenuOpen.value = false
  if (restoreFocus) nextTick(() => moreMenuButtonEl.value?.focus())
}
function handleMoreMenuEscape() {
  closeMoreMenu(true)
}
function onExportSubmenuFocusOut(e: FocusEvent) {
  const wrap = e.currentTarget as HTMLElement | null
  if (wrap && e.relatedTarget instanceof Node && wrap.contains(e.relatedTarget)) return
  exportMenuOpen.value = false
}
function toggleMoreMenu(e: Event) {
  e.stopPropagation()
  moreMenuOpen.value = !moreMenuOpen.value
  exportMenuOpen.value = false
  locateMenuOpen.value = false
}
// composer 的 `/export` 指令：打开更多菜单里的导出格式选项。
function openExportFromComposer() {
  moreMenuOpen.value = true
  exportMenuOpen.value = true
  locateMenuOpen.value = false
}

// ---- 定位下拉：列出所有用户提问，点击跳转到对应消息。
const locateMenuOpen = ref(false)
const locateMenuEl = ref<HTMLElement>()
const locateFilter = ref('')
const locateInputEl = ref<HTMLInputElement>()
interface PromptEntry {
  idx: number
  seq: number
  uuid?: string
  text: string
  summary: string
  time: string
}

function isPromptMessage(m: Msg): boolean {
  return (
    m.role === 'user' &&
    !m.metaKind &&
    !isToolOnly(m) &&
    !isCaveatOnlyMsg(m) &&
    !isAskUserQuestionInstructionOnlyMsg(m) &&
    !systemEventLabel(m)
  )
}

function plainMessageText(m: Msg): string {
  return m.blocks
    .filter((b) => b.kind === 'text' && b.text)
    .map((b) => (b.text ?? '').replace(/<[^>]*>/g, '').trim())
    .filter(Boolean)
    .join('\n')
    .trim()
}

function assistantSummaryAfter(index: number): string {
  for (let i = index + 1; i < props.messages.length; i++) {
    const message = props.messages[i]
    if (isPromptMessage(message)) break
    if (effectiveRole(message) !== 'assistant') continue
    const text = plainMessageText(message)
    if (text) return text
  }
  return ''
}

const promptEntries = computed<PromptEntry[]>(() => {
  const entries: PromptEntry[] = []
  for (let i = 0; i < props.messages.length; i++) {
    const m = props.messages[i]
    if (!isPromptMessage(m)) continue
    const text = plainMessageText(m) || `#${entries.length + 1}`
    entries.push({
      idx: i,
      seq: entries.length + 1,
      uuid: m.uuid,
      text,
      summary: assistantSummaryAfter(i),
      time: formatTime(m.timestamp),
    })
  }
  return entries
})
const promptIndexSet = computed(() => new Set(promptEntries.value.map((entry) => entry.idx)))

// 导轨是辅助视图，不参与会话首屏渲染；会话内容稳定后再在浏览器空闲时挂载和计算。
const railReady = ref(false)
let railIdleHandle: number | null = null
let railFallbackTimer: ReturnType<typeof setTimeout> | null = null

function cancelRailReady() {
  if (railIdleHandle !== null) {
    const idleWindow = window as Window & { cancelIdleCallback?: (handle: number) => void }
    idleWindow.cancelIdleCallback?.(railIdleHandle)
    railIdleHandle = null
  }
  if (railFallbackTimer !== null) {
    clearTimeout(railFallbackTimer)
    railFallbackTimer = null
  }
}

function scheduleRailReady() {
  cancelRailReady()
  railReady.value = false
  nextTick(() => {
    const enable = () => {
      railIdleHandle = null
      railFallbackTimer = null
      railReady.value = true
      refreshRailActive()
    }
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
    }
    if (idleWindow.requestIdleCallback) {
      railIdleHandle = idleWindow.requestIdleCallback(enable, { timeout: 500 })
    } else {
      railFallbackTimer = setTimeout(enable, 120)
    }
  })
}

watch(
  () => `${props.session.path}:${props.session.id}`,
  () => scheduleRailReady(),
)

const railEntries = computed(() => {
  const entries = promptEntries.value
  const windowSize = Math.min(chatRailCount.value, entries.length)
  if (entries.length <= windowSize) return entries
  const radius = Math.floor((windowSize - 1) / 2)

  // 让当前屏幕中部的用户消息稳定落在 61 个刻度的中间；滚到首尾时向另一侧补齐。
  const center = Math.max(
    0,
    entries.findIndex((entry) => entry.idx === railActiveIndex.value),
  )
  const start = Math.min(
    Math.max(0, center - radius),
    entries.length - windowSize,
  )
  return entries.slice(start, start + windowSize)
})
const filteredPromptEntries = computed(() => {
  const q = locateFilter.value.trim().toLowerCase()
  if (!q) return promptEntries.value
  return promptEntries.value.filter((e) => e.text.toLowerCase().includes(q))
})
const piLeafOptions = computed(() =>
  (props.piTree ?? []).filter((node) => node.terminal),
)
function piBranchLabel(node: PiTreeNode): string {
  const kind = node.kind || 'entry'
  return `#${node.ordinal + 1} ${kind}`
}
function toggleLocateMenu(e: Event) {
  e.stopPropagation()
  locateMenuOpen.value = !locateMenuOpen.value
  moreMenuOpen.value = false
  exportMenuOpen.value = false
  if (locateMenuOpen.value) {
    if (isPiFamily(props.agent) && props.piHasOlder) emit('loadPiAll')
    locateFilter.value = ''
    nextTick(() => locateInputEl.value?.focus())
  }
}
function jumpToPrompt(entry: PromptEntry) {
  locateMenuOpen.value = false
  flashMessage(entry.idx, entry.uuid)
}
function highlightLocateText(text: string): string {
  const q = locateFilter.value.trim()
  if (!q) return escapeHtml(text)
  const escaped = escapeHtml(text)
  const qEscaped = escapeHtml(q)
  const re = new RegExp(`(${qEscaped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
  return escaped.replace(re, '<mark class="locate-hl">$1</mark>')
}
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function onDocClick(e: MouseEvent) {
  if (moreMenuOpen.value && !(moreMenuEl.value && moreMenuEl.value.contains(e.target as Node))) {
    closeMoreMenu()
  }
  if (locateMenuOpen.value) {
    if (!(locateMenuEl.value && locateMenuEl.value.contains(e.target as Node))) {
      locateMenuOpen.value = false
    }
  }
}
</script>

<template>
  <div class="chat-head">
    <button class="icon-btn" v-tooltip="t('chat.back')" @click="$emit('back')">
      <IconArrowLeft />
    </button>
    <button
      v-if="sessionNavigatorEnabled && !liveSession && !trashed"
      type="button"
      class="icon-btn"
      :class="{ active: sessionNavigatorOpen }"
      :aria-label="t(sessionNavigatorOpen ? 'chat.sessionNavigator.hide' : 'chat.sessionNavigator.show')"
      :aria-expanded="!!sessionNavigatorOpen"
      v-tooltip="t(sessionNavigatorOpen ? 'chat.sessionNavigator.hide' : 'chat.sessionNavigator.show')"
      @click="$emit('toggleSessionNavigator')"
    >
      <IconList />
    </button>
    <div class="chat-head-info">
      <div class="t">
        <span class="t-text">{{ session.title }}</span>
        <button
          v-if="!trashed && canManageFile"
          class="title-rename-ic"
          v-tooltip="t('chat.action.rename')"
          @click="$emit('rename')"
        >
          <IconPencil />
        </button>
      </div>
      <div class="s">
        <span>{{
          t('chat.statsNoTime', {
            u: stats.u,
            a: stats.a,
          })
        }}</span>
        <span v-if="session.modified" class="session-time">{{ t('session.updated', { time: formatTime(session.modified) }) }}</span>
        <span
          v-if="live && !trashed"
          class="live-badge"
          v-tooltip="t('chat.live.tooltip')"
        >
          <span class="live-dot" />
          <span class="live-label">{{ t('chat.live') }}</span>
        </span>
        <span v-if="historyOnly" class="codex-special-tag" :aria-label="t('list.codex.historyOnlyHint')" v-tooltip="t('list.codex.historyOnlyHint')">
          {{ t('list.codex.historyOnly') }}
        </span>
        <span v-if="sessionArchived" class="codex-special-tag">
          {{ t('list.codex.archived') }}
        </span>
        <span v-if="session.id" class="session-id" v-tooltip="session.id">
          <span class="session-id-label">{{ t('session.id') }}</span>
          <span class="session-id-text">{{ displaySessionId(session.id) }}</span>
          <button
            class="session-id-copy"
            v-tooltip="t('chat.action.copyId')"
            @click="$emit('copyId')"
          >
            <IconCopy />
          </button>
        </span>
        <GitBranchControl
          :cwd="cwd || session.cwd"
          :disabled="!!liveSession && liveSession.turnState !== 'idle'"
        />
        <label v-if="isPiFamily(agent) && piLeafOptions.length > 1" class="pi-branch-picker">
          <span class="pi-branch-picker-label">{{ t('chat.pi.branch') }}</span>
          <select
            :value="piLeafId || ''"
            :disabled="piLoadingOlder"
            :aria-label="t('chat.pi.branch')"
            @change="$emit('piLeafChange', ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="node in piLeafOptions" :key="node.id" :value="node.id">
              {{ piBranchLabel(node) }}
            </option>
          </select>
        </label>
      </div>
    </div>
    <!-- 会话统计 + 折叠 Tool calls：原本住在 ChatTopbar.ct-actions 里，
         与 chat-head 的 5 个会话级 icon 隔一行 40px topbar 在同一垂直线上。
         挪进 chat-head 后顶栏只剩 scope+search 一条横线。toolsCollapsed
         走 chatToolbar 模块 ref 共享，原 ChatTopbar 的对应按钮已删除。 -->
    <button
      v-if="!trashed && agent !== 'agy'"
      class="icon-btn"
      v-tooltip="t('chat.tb.sessionStats')"
      @click="$emit('openSessionStats')"
    >
      <IconChart />
    </button>
    <div ref="locateMenuEl" class="locate-menu-wrap">
      <button
        class="icon-btn"
        :class="{ active: locateMenuOpen }"
        v-tooltip="t('chat.tb.locate')"
        @click="toggleLocateMenu"
      >
        <IconLocate />
      </button>
      <div v-if="locateMenuOpen" class="locate-menu" role="menu">
        <div class="locate-menu-search">
          <input
            ref="locateInputEl"
            v-model="locateFilter"
            class="locate-search-input"
            :placeholder="t('chat.tb.locate.placeholder')"
            @keydown.escape.stop="locateMenuOpen = false"
          />
        </div>
        <div class="locate-menu-list">
          <button
            v-for="entry in filteredPromptEntries"
            :key="entry.idx"
            class="locate-menu-item"
            role="menuitem"
            @click="jumpToPrompt(entry)"
          >
            <span class="locate-item-idx">#{{ entry.seq }}</span>
            <span class="locate-item-text" v-html="highlightLocateText(entry.text)"></span>
            <span class="locate-item-time">{{ entry.time }}</span>
          </button>
          <div v-if="!filteredPromptEntries.length" class="locate-menu-empty">
            {{ t('chat.empty') }}
          </div>
        </div>
      </div>
    </div>
    <button
      v-if="hiddenCount > 0"
      class="icon-btn"
      :class="{ active: showHidden }"
      v-tooltip="showHidden ? t('chat.action.hideHidden') : t('chat.action.showHidden')"
      @click="showHidden = !showHidden"
    >
      <component :is="showHidden ? IconEye : IconEyeOff" />
      <span class="hidden-badge">{{ hiddenCount }}</span>
    </button>
    <span class="chat-head-sep" />
    <!-- 在窗口内 resume（TUI）：仅只读详情。live chat 里已在对话中，无需再开 TUI tab。 -->
    <button
      v-if="!liveSession && !trashed"
      class="icon-btn"
      :class="{ disabled: !canResumeHere }"
      v-tooltip="historyOnly ? t('list.codex.historyOnlyHint') : canResumeHere ? t('chat.action.resumeHere') : t('chat.action.resumeUnavailable')"
      :disabled="!canResumeHere"
      @click="canResumeHere && $emit('resumeHere')"
    >
      <IconPlay />
    </button>
    <!-- 打开目录 / 导出：read 与 live chat 两种模式都需要。 -->
    <button
      v-if="!trashed && agent !== 'opencode' && !historyOnly"
      class="icon-btn"
      v-tooltip="t('chat.action.reveal')"
      @click="$emit('reveal')"
    >
      <IconFolder />
    </button>
    <!-- 刷新：仅只读详情。live chat 是实时流，无需手动刷新。 -->
    <button
      v-if="!liveSession && !trashed"
      class="icon-btn"
      v-tooltip="t('chat.action.refresh')"
      @click="$emit('refresh')"
    >
      <IconRefresh />
    </button>
    <span v-if="!trashed" class="chat-head-sep" />
    <div ref="moreMenuEl" class="export-menu-wrap chat-more-wrap">
      <button
        class="icon-btn"
        ref="moreMenuButtonEl"
        :class="{ active: moreMenuOpen }"
        :aria-label="t('chat.tb.moreActions')"
        :aria-haspopup="'menu'"
        :aria-expanded="moreMenuOpen"
        v-tooltip:top="t('chat.tb.moreActions')"
        @click="toggleMoreMenu"
      >
        <IconMore />
      </button>
      <div v-if="moreMenuOpen" class="export-menu chat-more-menu" role="menu" @keydown.esc.stop="handleMoreMenuEscape">
        <button
          class="export-menu-item"
          role="menuitem"
          :aria-label="toolsCollapsed ? t('chat.tb.tools.expand') : t('chat.tb.tools.collapse')"
          @click="toggleTools"
        >
          <component :is="toolsCollapsed ? IconUnfold : IconFold" />
          <span>{{ toolsCollapsed ? t('chat.tb.tools.expand') : t('chat.tb.tools.collapse') }}</span>
        </button>
        <button
          v-if="!liveSession"
          class="export-menu-item"
          role="menuitem"
          :aria-label="readToolCallsVisible ? t('chat.action.hideToolCalls') : t('chat.action.showToolCalls')"
          @click="toggleReadToolCalls"
        >
          <IconWrench />
          <span>{{ readToolCallsVisible ? t('chat.action.hideToolCalls') : t('chat.action.showToolCalls') }}</span>
        </button>
        <button
          v-if="!liveSession"
          class="export-menu-item"
          role="menuitem"
          :aria-label="readThinkingVisible ? t('chat.action.hideThinking') : t('chat.action.showThinking')"
          @click="toggleReadThinking"
        >
          <IconAtom />
          <span>{{ readThinkingVisible ? t('chat.action.hideThinking') : t('chat.action.showThinking') }}</span>
        </button>
        <div
          v-if="!trashed"
          class="chat-more-export-wrap"
          @mouseenter="exportMenuOpen = true"
          @mouseleave="exportMenuOpen = false"
          @focusin="exportMenuOpen = true"
          @focusout="onExportSubmenuFocusOut"
        >
          <button
            class="export-menu-item chat-more-export-trigger"
            role="menuitem"
            aria-haspopup="menu"
            :aria-expanded="exportMenuOpen"
            @click="exportMenuOpen = true"
          >
            <IconDownload />
            <span>{{ t('chat.tb.export') }}</span>
            <IconChevronRight class="chat-more-chevron" />
          </button>
          <div v-if="exportMenuOpen" class="export-menu chat-more-export-menu" role="menu">
            <button
              class="export-menu-item"
              role="menuitem"
              @click="closeMoreMenu(); $emit('exportMd')"
            >
              <IconMarkdown />
              <span>{{ t('chat.tb.export.md') }}</span>
            </button>
            <button
              class="export-menu-item"
              role="menuitem"
              @click="closeMoreMenu(); $emit('exportHtml')"
            >
              <IconHtml />
              <span>{{ t('chat.tb.export.html') }}</span>
            </button>
            <button
              class="export-menu-item"
              role="menuitem"
              @click="closeMoreMenu(); $emit('exportJson')"
            >
              <IconJson />
              <span>{{ t('chat.tb.export.json') }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
    <!-- 删除：read 与 live chat 两种模式都有（chat 里删 = 软删并停掉当前会话）。 -->
    <button
      v-if="!trashed && sessionCanDelete(agent, session.path)"
      class="icon-btn danger"
      v-tooltip="t('chat.action.delete')"
      @click="$emit('delete')"
    >
      <IconTrash />
    </button>
    <button
      v-if="!liveSession && trashed"
      class="icon-btn chat-restore-btn"
      v-tooltip="t('trash.restore')"
      @click="$emit('restore')"
    >
      <IconRestore />
    </button>
  </div>

  <div class="chat-body">
    <ChatRail
      :entries="showChatRail && railReady ? railEntries : []"
      :active-index="railActiveIndex"
      @jump="flashMessage"
    />
    <div class="chat-main">
      <div ref="scrollEl" class="chat-scroll" :class="{ 'has-composer': !!liveSession }">
        <div v-if="piLoadingOlder" class="pi-history-loading">
          <span class="pi-history-spinner" />
          {{ t('common.loading') }}
        </div>
        <div ref="innerEl" class="chat-inner">
      <!-- 虚拟滚动列表：只有可见窗口 + overscan 的展示行真正挂 DOM。普通展示行映射一条源消息，
           reasoning group 映射一段连续源消息；滚动、搜索和消息操作仍用 source index。 -->
      <div
        ref="vlistEl"
        class="chat-vlist"
        :style="shouldVirtualize
          ? { height: totalSize + 'px', position: 'relative', width: '100%' }
          : { position: 'relative', width: '100%' }"
      >
      <div
        v-for="vr in renderedRows"
        :key="vr.displayIndex"
        :ref="shouldVirtualize ? measureRow : undefined"
        :data-index="vr.displayIndex"
        class="msg-vrow"
        :style="shouldVirtualize
          ? { position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vr.start - listScrollMargin}px)` }
          : { width: '100%' }"
      >
      <template v-for="displayRow in [displayRows[vr.displayIndex]]" :key="displayRow.key">
      <div
        v-if="displayRow.kind === 'thinking-group'"
        v-show="!displayRow.hidden || showHidden"
        class="msg-row assistant reasoning-group-row"
        :class="[
          { 'msg-flash': displayRow.sourceIndices.includes(flashIdx ?? -1), 'msg-hidden': displayRow.hidden && showHidden, 'row-active': hoveredKey === displayRow.key },
        ]"
        data-search-scope="assistant"
        :data-msg-idx="displayRow.sourceIndex"
        :data-msg-uuid="messages[displayRow.sourceIndex]?.uuid ?? ''"
        @mouseenter="hoveredKey = displayRow.key"
        @mouseleave="hoveredKey === displayRow.key && (hoveredKey = null)"
      >
        <details
          class="thinking-block reasoning-group"
          :open="isDetailOpen(displayRow.key, -1)"
          @toggle="onDetailToggle(displayRow.key, -1, $event)"
        >
          <summary class="thinking-summary">
            <IconAtom class="thinking-icon" aria-hidden="true" />
            <span class="thinking-label">{{ t('tool.thinkingSteps', { n: displayRow.steps.length }) }}</span>
            <span class="thinking-chev"><IconChevronRight /></span>
          </summary>
          <div class="reasoning-group-body">
            <div
              v-for="(step, stepIndex) in displayRow.steps"
              :key="`${step.messageIndex}:${step.blockIndex}`"
              class="reasoning-group-step"
              data-search-scope="assistant"
            >
              <div class="reasoning-group-step-label">{{ t('tool.thinkingStep', { n: stepIndex + 1 }) }}</div>
              <div class="thinking-content" v-rich-html="renderText(step.block.text ?? '')" />
            </div>
          </div>
        </details>
        <div class="msg-actions">
          <button
            v-if="!liveSession"
            class="msg-action-btn"
            type="button"
            :aria-label="t(displayRow.hidden ? 'chat.action.unhideThinkingGroup' : 'chat.action.hideThinkingGroup')"
            v-tooltip="t(displayRow.hidden ? 'chat.action.unhideThinkingGroup' : 'chat.action.hideThinkingGroup')"
            @click="toggleHideThinkingGroup(displayRow)"
          >
            <component :is="displayRow.hidden ? IconEye : IconEyeOff" />
          </button>
        </div>
      </div>
      <template v-else>
      <template v-for="m in [messages[vr.index]]" :key="vr.index">
      <div
        v-show="rowHasContent(m) && (!isHidden(m, vr.index) || showHidden)"
        class="msg-row"
        :class="[
          contextUsageOf(m) ? 'assistant' : systemEventLabel(m) ? 'system' : m.metaKind ? 'meta' : isToolOnly(m) ? 'tool-only' : effectiveRole(m),
          { 'msg-flash': flashIdx === vr.index, 'msg-hidden': isHidden(m, vr.index) && showHidden, 'row-active': hoveredKey === msgKey(m, vr.index) },
        ]"
        :data-search-scope="rowScope(m)"
        :data-msg-idx="vr.index"
        :data-msg-uuid="m.uuid ?? ''"
        @mouseenter="hoveredKey = msgKey(m, vr.index)"
        @mouseleave="hoveredKey === msgKey(m, vr.index) && (hoveredKey = null)"
      >
        <!-- /context 的可视化面板：放在最前，无论它来自 live 的 assistant 消息还是离线回看的
             command-output 落盘记录，都升级成可折叠卡片（而非灰泡里的原始 markdown 表 / 命令输出框）。 -->
        <ContextWindowCard v-if="contextUsageOf(m)" :usage="contextUsageOf(m)!" />

        <!-- System events (e.g. /rename) render as a small centered line,
             not a "Me" bubble — they're meta facts, not user prose. -->
        <div v-else-if="systemEventLabel(m)" class="system-event">
          {{ systemEventLabel(m) }}
        </div>

        <!-- System-injected user records (compaction summary, skill injection,
             task notifications, command output). Not "Me" prose — render like an
             assistant turn. Command output / system notes use the same lightweight
             disclosure as thinking; other meta records retain their labeled card. -->
        <div v-else-if="m.metaKind" class="bubble meta-msg">
          <div class="role-tag">
            <span class="name">
              <component :is="agentIcons[agent]" class="agent-icon" :class="agent" />
              {{ assistantName }}
            </span>
          </div>
          <component
            :is="m.metaKind === 'recap' || m.metaKind === 'cancelled' ? 'div' : 'details'"
            :class="m.metaKind === 'recap' || m.metaKind === 'cancelled'
              ? `thinking-block meta-lightweight-block ${m.metaKind === 'cancelled' ? 'cancelled-block' : 'recap-block'}`
              : usesLightweightMetaStyle(m.metaKind) ? 'thinking-block meta-lightweight-block' : 'block-card'"
            :open="m.metaKind === 'recap' || m.metaKind === 'cancelled' ? undefined : isDetailOpen(vr.index, -1)"
            @toggle="onDetailToggle(vr.index, -1, $event)"
          >
            <component
              :is="m.metaKind === 'recap' || m.metaKind === 'cancelled' ? 'div' : 'summary'"
              :class="usesLightweightMetaStyle(m.metaKind) ? 'thinking-summary' : 'block-summary'"
            >
              <template v-if="usesLightweightMetaStyle(m.metaKind)">
                <component :is="lightweightMetaIcon(m.metaKind)" class="thinking-icon" aria-hidden="true" />
                <span class="thinking-label">{{ metaKindLabel(m.metaKind) }}</span>
                <span v-if="m.metaKind !== 'recap' && m.metaKind !== 'cancelled'" class="thinking-chev"><IconChevronRight /></span>
              </template>
              <template v-else>
                <span class="chev"><IconChevronRight /></span>
                <span class="label meta-summary-label">{{ metaKindLabel(m.metaKind) }}</span>
              </template>
            </component>
            <div :class="usesLightweightMetaStyle(m.metaKind) ? 'thinking-content' : 'block-body'">
              <template v-for="(b, bi) in m.blocks" :key="bi">
                <template v-if="b.kind === 'text'">
                  <dl v-if="metaFieldsOf(b.text ?? '')" class="meta-fields">
                    <template v-for="(f, fi) in metaFieldsOf(b.text ?? '')!" :key="fi">
                      <dt class="meta-field-key">{{ f.key }}</dt>
                      <dd class="meta-field-val">{{ f.value }}</dd>
                    </template>
                  </dl>
                  <pre v-else-if="metaIsPre(m)">{{ cleanMetaText(b.text ?? '') }}</pre>
                  <div v-else class="text-run" v-rich-html="metaBlockHtml(m.metaKind, b.text ?? '')" />
                </template>
              </template>
            </div>
          </component>
        </div>

        <div v-else-if="isToolOnly(m)" style="max-width: 86%; min-width: 0">
          <template v-for="(b, bi) in m.blocks" :key="bi">
            <div
              v-if="shouldRenderPiTodoSummary(b)"
              class="pi-todo-summary"
              data-search-scope="tools-other"
              v-rich-html="renderText(piTodoSummaryMarkdown(piTodoSummaryForResult(b)!))"
            />
            <ToolResult
              v-else-if="b.kind === 'tool_result' && shouldShowToolResult(b)"
              :block="b"
              :cwd="cwd"
              :persist-open="isDetailOpen(vr.index, bi, 'r')"
              @toggle="v => onResultToggle(vr.index, bi, v)"
            />
          </template>
        </div>

        <template v-else>
          <!-- 图片缩略图：浮在气泡上方、页面背景上（不进灰底气泡），小缩略图自适应比例、
               点击放大。参考 Claude 客户端：用户图片在「Me」气泡之上独立成排。 -->
          <div v-if="imageBlocks(m).length" class="msg-images">
            <button
              v-for="(b, bi) in imageBlocks(m)"
              :key="'img' + bi"
              type="button"
              class="msg-image-thumb"
              :class="{ 'is-image-unavailable': imageUnavailable(b) }"
              :aria-label="imageUnavailable(b) ? t('chat.image.unavailable') : t('chat.image.open')"
              @click="openImagePreview(m, b)"
            >
              <template v-if="imageUnavailable(b)">
                <div class="msg-image-missing">
                  <IconImageOff class="msg-image-missing-icon" />
                  <span>{{ t('chat.image.unavailable') }}</span>
                  <small>{{ fileName(b.imageSrc!) }}</small>
                </div>
              </template>
              <img
                v-else
                :src="imageSrcUrl(b.imageSrc!)"
                loading="lazy"
                decoding="async"
                alt=""
                @error="markImageUnavailable(b)"
              />
              <span v-if="b.inlinePlaceholder" class="msg-image-tag">{{ t('chat.composer.pastedImage') }}</span>
            </button>
          </div>

          <!-- 文件附件 chip：浮在气泡上方，点击用系统默认程序外部打开。 -->
          <div v-if="fileBlocks(m).length" class="msg-files">
            <button
              v-for="(b, bi) in fileBlocks(m)"
              :key="'file' + bi"
              type="button"
              class="msg-file-chip"
              v-tooltip="b.isDir ? t('chat.folder.open') : t('chat.file.open')"
              @click="openFile(b)"
            >
              <component :is="b.isDir ? IconFolder : fileIconFor(b.filePath!)" class="msg-file-icon" />
              <span class="msg-file-name">{{ fileName(b.filePath!) }}</span>
            </button>
          </div>

          <div v-if="hasBubbleBody(m)" class="bubble" :class="effectiveRole(m)">
          <div class="role-tag">
            <span class="name">
              <component
                v-if="effectiveRole(m) === 'assistant'"
                :is="agentIcons[agent]"
                class="agent-icon"
                :class="agent"
              />
              {{ effectiveRole(m) === 'user' ? t('chat.role.me') : assistantName }}
            </span>
            <span v-if="m.model" class="tool-chip">{{ formatModelName(m.model) }}</span>
            <span v-if="m.sidechain" class="sidechain-badge">
              {{ t('chat.badge.subtask') }}
            </span>
          </div>

          <CollapsibleBox :enabled="effectiveRole(m) === 'user'" :max-height="320">
            <template v-for="({ block: b, blockIndex: bi, steps, kind }, entryIndex) in displayBlocks(m, vr.index)" :key="`${bi}:${entryIndex}`">
              <details
                v-if="kind === 'thinking-group'"
                class="thinking-block reasoning-group"
                :open="isDetailOpen(m.uuid ?? vr.index, bi, 'thinking-group')"
                @toggle="onDetailToggle(m.uuid ?? vr.index, bi, $event, 'thinking-group')"
              >
                <summary class="thinking-summary">
                  <IconAtom class="thinking-icon" aria-hidden="true" />
                  <span class="thinking-label">{{ t('tool.thinkingSteps', { n: steps?.length ?? 0 }) }}</span>
                  <span class="thinking-chev"><IconChevronRight /></span>
                </summary>
                <div class="reasoning-group-body">
                  <div
                    v-for="(step, stepIndex) in steps"
                    :key="step.blockIndex"
                    class="reasoning-group-step"
                    data-search-scope="assistant"
                  >
                    <div class="reasoning-group-step-label">{{ t('tool.thinkingStep', { n: stepIndex + 1 }) }}</div>
                    <div class="thinking-content" v-rich-html="renderText(step.block.text ?? '')" />
                  </div>
                </div>
              </details>
              <template v-else>
              <div v-if="b.kind === 'text'" class="text-run" v-rich-html="renderBubble(m, b.text ?? '')" />
              <div v-else-if="isCodexPluginFileBlock(b)" class="text-run" v-rich-html="codexPluginFileHtml(b)" />

              <!-- AskUserQuestion 是 Claude 的提问工具。历史回放也使用和 live 一致的
                   选择题视觉；对应的 user/tool_result 协议记录在下方被隐藏并合并进状态。 -->
              <ChatQuestionPrompt
                v-else-if="isAskUserQuestion(b) && askUserQuestionRequest(b)"
                :request="askUserQuestionRequest(b)!"
                :agent="agent"
                :readonly="true"
                :history-result="askUserQuestionResult(b)"
                :data-search-scope="toolUseScope(b)"
              />

              <!-- image 块已渲染在气泡上方，正文里跳过 -->

              <details
                v-else-if="b.kind === 'thinking'"
                class="thinking-block"
                :open="isDetailOpen(vr.index, bi)"
                @toggle="onDetailToggle(vr.index, bi, $event)"
              >
                <summary class="thinking-summary">
                  <IconAtom class="thinking-icon" aria-hidden="true" />
                  <span class="thinking-label">{{ thinkingLabel(vr.index) }}</span>
                  <span class="thinking-chev"><IconChevronRight /></span>
                </summary>
                <div class="thinking-content" v-rich-html="renderText(b.text ?? '')" />
              </details>

              <!-- Pi 的 todo 直接按 Markdown 文本显示，不再套通用工具卡。 -->
              <div
                v-else-if="isPiTodoToolUse(b) && shouldShowToolUse(b) && piTodoView(b)"
                class="pi-todo-plain"
                :class="`status-${piTodoView(b)!.status}`"
                :data-search-scope="toolUseScope(b)"
              >
                <div
                  v-rich-html="renderText(`**todo** ${piTodoView(b)!.action === 'update' ? '→' : '+'} ${piTodoView(b)!.subject}\n\`${piTodoView(b)!.symbol} ${piTodoView(b)!.statusLabel}\``)"
                ></div>
              </div>

              <!-- Pi 读取 skill 只保留一行状态提示，正文属于执行上下文，不挤占会话阅读。 -->
              <div
                v-else-if="isPiSkillReadToolUse(b) && shouldShowToolUse(b)"
                class="pi-skill-read-plain"
                :data-search-scope="toolUseScope(b)"
              >
                正在读取 {{ piSkillName(b) }} skill
              </div>

              <div
                v-else-if="isStructuredFileChangeToolUse(b) && shouldShowToolUse(b)"
                class="inline-tool-code inline-tool-code-flat"
                :data-search-scope="toolUseScope(b)"
              >
                <div
                  class="codex-apply-patch"
                  v-html="fileChangeToolHtml(b)"
                />
              </div>

              <div
                v-else-if="isCodexInlineCodeToolUse(b) && shouldShowToolUse(b)"
                class="inline-tool-code inline-tool-code-flat"
                :data-search-scope="toolUseScope(b)"
              >
                <div
                  :class="toolUseCodeClass(b)"
                  v-html="toolUseCodeHtml(b)"
                />
              </div>

              <div
                v-else-if="isPiFileMutationToolUse(b) && shouldShowToolUse(b)"
                class="inline-tool-code inline-tool-code-flat"
                :data-search-scope="toolUseScope(b)"
              >
                <div :class="toolUseCodeClass(b)" v-html="toolUseCodeHtml(b)" />
              </div>

              <details
                v-else-if="b.kind === 'tool_use' && shouldShowToolUse(b)"
                class="block-card"
                :class="{ 'in-user': effectiveRole(m) === 'user' }"
                :data-search-scope="toolUseScope(b)"
                :open="isDetailOpen(vr.index, bi)"
                @toggle="onDetailToggle(vr.index, bi, $event)"
              >
                <summary class="block-summary">
                  <span class="chev"><IconChevronRight /></span>
                  <span class="label" :class="{ error: b.isError }">{{ toolLabel(b) }}</span>
                </summary>
                <div class="block-body">
                  <pre class="lang-json" v-html="prettifyAndHighlightJson(b.toolInput ?? '')" />
                  <ToolResult
                    v-if="inlinedResultFor(b)"
                    :block="inlinedResultFor(b)!"
                    :cwd="cwd"
                    :persist-open="isDetailOpen(vr.index, bi, 'r')"
                    @toggle="v => onResultToggle(vr.index, bi, v)"
                  />
                </div>
              </details>

              <div
                v-else-if="shouldRenderPiTodoSummary(b)"
                class="pi-todo-summary"
                data-search-scope="tools-other"
                v-rich-html="renderText(piTodoSummaryMarkdown(piTodoSummaryForResult(b)!))"
              />

              <ToolResult
                v-else-if="b.kind === 'tool_result' && shouldShowToolResult(b)"
                :block="b"
                :cwd="cwd"
                :in-user="effectiveRole(m) === 'user'"
                :persist-open="isDetailOpen(vr.index, bi, 'r')"
                @toggle="v => onResultToggle(vr.index, bi, v)"
              />
              </template>
            </template>
          </CollapsibleBox>
          </div>

          <!-- 文件改动型 tool_result：作为本条消息的一部分整块展示在气泡下方、时间行上方，
               与发起它的「Tool call · Edit」同属一条消息（diff 自成卡片便于一眼看改动）。 -->
          <template v-for="(b, bi) in m.blocks" :key="'fc' + bi">
            <div
              v-if="b.kind === 'tool_use' && shouldShowAttachedResult(b)"
              class="attached-result"
              data-search-scope="tools-edit"
            >
              <ToolResult
                :block="attachedResultFor(b)!"
                :cwd="cwd"
                :persist-open="isDetailOpen(vr.index, bi, 'r')"
                @toggle="v => onResultToggle(vr.index, bi, v)"
              />
            </div>
          </template>

          <!-- 悬停操作行：与气泡平级、在「气泡下方」按行内排布（不再绝对定位贴边，
               故不会压到紧随其后的 tool-only 结果卡上）。时间统一藏起，hover 才露出。 -->
          <div class="msg-actions">
            <span class="msg-time">{{ formatTime(m.timestamp) }}</span>
            <span
              v-if="messageExecutionLabel(m, vr.index)"
              class="msg-execution-time"
              :title="t('chat.message.executionTime', { duration: messageExecutionLabel(m, vr.index)! })"
            >
              {{ messageExecutionLabel(m, vr.index) }}
            </span>
            <button
              v-if="cancelledPrompt?.index === vr.index"
              class="msg-action-btn"
              type="button"
              :aria-label="t('chat.action.editMsg')"
              v-tooltip="t('chat.action.editMsg')"
              @click="editCancelledPrompt"
            >
              <IconPencil />
            </button>
            <button
              class="msg-action-btn"
              type="button"
              v-tooltip="copiedMsgKey === msgKey(m, vr.index) ? t('chat.action.copied') : t('chat.action.copyMsg')"
              @click="copyMsg(m, vr.index)"
            >
              <component :is="copiedMsgKey === msgKey(m, vr.index) ? IconCheck : IconCopy" />
            </button>
            <!-- 隐藏消息仅在只读详情里出现：直播 chat 进行中无需隐藏自己刚发的消息。 -->
            <button
              v-if="!liveSession"
              class="msg-action-btn"
              type="button"
              v-tooltip="isHidden(m, vr.index) ? t('chat.action.unhideMsg') : t('chat.action.hideMsg')"
              @click="toggleHideMsg(m, vr.index)"
            >
              <component :is="isHidden(m, vr.index) ? IconEye : IconEyeOff" />
            </button>
          </div>
        </template>
      </div>
      </template>
      </template>
      </template>
      </div>
      </div>

      <!-- §10.6 流式预览：正在生成的文本块打字机（仅 Claude 产 delta；Codex 永不出现）。
           权威 assistant 记录到达即清空 live、真气泡入列表 —— 同位替换，无闪。 -->
      <div v-if="liveSession && liveSession.live" class="msg-row assistant">
        <div class="bubble assistant">
          <div class="role-tag">
            <span class="name">
              <component :is="agentIcons[agent]" class="agent-icon" :class="agent" />
              {{ assistantName }}
            </span>
          </div>
          <!-- 即时 markdown（v-html）：与定稿气泡同款渲染，定稿时同位无缝替换。 -->
          <div class="text-run" v-html="streamingHtml" />
        </div>
      </div>
      <!-- live 模式：工具卡片隐藏时仍持续说明正在调用什么；整轮结束后短暂保留完成反馈。 -->
      <Transition name="chat-running-feedback">
        <div
          v-if="runningFeedback"
          class="chat-running-row"
          :class="[
            runningFeedback.kind === 'running' ? { retrying: liveSession?.retry } : `is-${runningFeedback.kind}`,
            { 'is-finished': runningFeedback.kind !== 'running' },
          ]"
        >
          <template v-if="runningFeedback.kind === 'running'">
            <component :is="agentIcons[agent]" class="chat-running-star" :class="agent" />
            <span class="chat-running-label" :data-text="runningVerb">{{ runningVerb }}</span>
            <span class="chat-running-time">{{ runningElapsedLabel }}</span>
            <Transition name="chat-running-tool" mode="out-in">
              <span
                v-if="runningToolLabel"
                :key="runningToolKey"
                class="chat-running-tool"
                :class="[runningToolActivity?.phase, { stale: runningToolStale }]"
              >
                <span class="chat-running-tool-dot" aria-hidden="true" />
                <span class="chat-running-tool-text">{{ runningToolLabel }}</span>
              </span>
            </Transition>
            <button
              v-if="liveSession"
              class="chat-running-stop"
              type="button"
              v-tooltip="t('chat.composer.stop')"
              @click="interruptChat(liveSession)"
            >
              <IconStop />
              <span>{{ t('chat.composer.stop') }}</span>
            </button>
          </template>
          <template v-else>
            <IconCheck v-if="runningFeedback.kind === 'completed'" class="chat-running-finish-icon" />
            <IconStop v-else class="chat-running-finish-icon" />
            <span class="chat-running-finish-label">{{ finishedTurnLabel }}</span>
            <span class="chat-running-time">{{ runningFeedback.elapsed }}</span>
          </template>
        </div>
      </Transition>

      <!-- live 模式：交互式工具权限对话框（Claude `--permission-prompt-tool stdio`）。
           CLI 门控某个工具时入队一条，用户在此放行 / 拒绝；应答或本轮结束即出队。 -->
      <ChatPermissionPrompt
        v-for="req in (liveSession ? liveSession.pendingPermissions : [])"
        :key="req.requestId"
        :request="req"
        :agent="agent"
        @choose="(c: PermissionChoice) => liveSession && respondPermission(liveSession, req, c)"
      />

      <!-- live 模式：模型向用户提的结构化选择题（Claude `AskUserQuestion`）。
           作答 / 取消都经 respondQuestion 回写控制协议；应答或本轮结束即出队。 -->
      <ChatQuestionPrompt
        v-for="q in (liveSession ? liveSession.pendingQuestions : [])"
        :key="q.requestId"
        :request="q"
        :agent="agent"
        @submit="(sel: QuestionSelection[]) => liveSession && respondQuestion(liveSession, q, sel)"
        @cancel="liveSession && respondQuestion(liveSession, q, null)"
      />

      <div v-if="!messages.length && !liveSession" class="empty" style="height: 200px">
        <div>{{ t('chat.empty') }}</div>
      </div>
      </div>
      </div>
      <!-- live GUI chat：底部输入框（Claude 客户端样式）—— 放 chat-main 内，与消息列同宽对齐 -->
      <ChatComposer
        v-if="liveSession"
        :session="liveSession"
        @open-export="openExportFromComposer"
        @rename="$emit('rename')"
        @fork="$emit('fork')"
        @archive="$emit('archive')"
      />
    </div>
  </div>

  <div v-if="messages.length" class="scroll-fab" :class="{ 'has-composer': !!liveSession }">
    <!-- read ⇄ chat 切到对方模式的开关：两个方向共用底部同一个 FAB 位置，按模式二选一显示，
         图标就地在 book（→read）/ 气泡（→chat）间切换 —— 同位置即可，不需要过渡飞线动画。 -->
    <button
      v-if="liveSession && hasReadView"
      class="fab fab-accent"
      v-tooltip="t('chat.action.switchToRead')"
      @click="$emit('switchToRead')"
    >
      <IconReader />
    </button>
    <button
      v-else-if="!liveSession && !trashed && !sessionArchived && canResumeHere && chatSupported(agent)"
      class="fab fab-accent"
      v-tooltip="t('chat.action.switchToChat')"
      @click="$emit('switchToChat')"
    >
      <IconChat />
    </button>
    <div v-if="newCount > 0 || !atTop || !atBottom" class="scroll-arrow-stack">
      <button
        v-if="newCount > 0"
        class="new-pill"
        @click="jumpToNewest"
      >
        {{ t('chat.newMessages', { n: newCount }) }}
      </button>
      <button
        v-if="!atTop"
        class="fab"
        v-tooltip="t('chat.action.top')"
        @click="scrollToTop"
      >
        <IconArrowUp />
      </button>
      <button
        v-if="!atBottom"
        class="fab"
        v-tooltip="t('chat.action.bottom')"
        @click="scrollToBottom"
      >
        <IconArrowDown />
      </button>
    </div>
  </div>

  <VueEasyLightbox
    :visible="lightboxVisible"
    :imgs="lightboxImgs"
    :index="lightboxIndex"
    @hide="lightboxVisible = false"
  />
</template>
