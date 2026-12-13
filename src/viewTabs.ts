// View tabs — session 查看 / GUI chat 的 tab 化管理。
//
// 对标 terminals.ts（TUI tab），但不需要 xterm：
//   session tab → 只读查看会话，msgs 从磁盘读取
//   chat tab    → live GUI chat（子进程由 chatSessions 管理），msgs 从 ChatSession 实时推送
//
// 每个 tab 按 (agent, projectKey) 归属，切项目时隐藏但不杀；和终端 tab 行为一致。

import { ref, computed } from 'vue'
import type { Agent, SessionMeta, Msg, PiTreeNode } from './types'
import { closeChat, type ChatSession } from './chatSessions'
import { sessionPathsEqual, type TabStatusKind } from './tabStatus'
import { snapshotMsgs } from './msgSnapshot'
import { activeViewTabId, panes, focusPane, ensureLayout } from './panes'

function normalizeStoredAgent(agent: unknown): Agent | null {
  if (agent === 'kimi') return 'kimicode'
  return agent === 'claude' || agent === 'codex' || agent === 'agy' || agent === 'opencode' || agent === 'grok' || agent === 'kimicode' || agent === 'pi' || agent === 'omp'
    ? agent
    : null
}

let nextViewTabId = 1

export interface ViewTab {
  uiId: number
  type: 'session' | 'chat' | 'git'
  agent: Agent
  projectKey: string
  /** 所属分屏格子 id（见 panes.ts）。 */
  paneId: number
  title: string
  createdAt: number
  // session tab
  session: SessionMeta | null
  /** 只读快照，永不就地改写 —— 只经 `setTabMsgs` 整体替换（见 msgSnapshot.ts）。 */
  msgs: Msg[]
  loadingMsgs: boolean
  /** msgs 是否已从磁盘装载。false = 只有壳：启动恢复时没读，或已被淘汰释放，
   *  等这个 tab 真正被显示时再按需读盘。 */
  msgsLoaded: boolean
  /** 最近一次被某个 pane 显示的时刻；淘汰按它排 LRU。 */
  lastShownAt: number
  /** Pi read-only branch state; omitted for other agents. */
  piTree: PiTreeNode[] | null
  piLeafId: string | null
  piHasOlder: boolean
  piOlderCursor: string | null
  piLoadingOlder: boolean
  piMessageCount: number
  piStats: { user: number; assistant: number } | null
  // chat tab
  chatSession: ChatSession | null
  /** 最近一次已查看的 GUI chat turn；用于只在后台完成后显示一次 done 状态。 */
  lastViewedChatTurnStartedAt: number
  /** 最近一次已查看的 GUI chat 错误；同一个错误只在后台提醒一次。 */
  lastViewedChatErrorKey: string | null
  // 来源会话（chat tab 续聊时绑定的原始 transcript）
  sourceSession: SessionMeta | null
  // live tail 状态（session tab 的文件追踪）
  liveTailing: boolean
  liveFadeTimer: number
  // 回收站来源（session tab 从回收站打开时）
  trashAgent: Agent | null
  // 导出历史来源 agent（可能与侧栏 agent 不同）
  importedAgent: Agent | null
  // git tab：仓库工作目录 + 当前查看的 ref（"working" 或 commit hash）
  gitCwd: string | null
  gitRef: string | null
  gitSelectedPath: string | null
}

export const viewTabs = ref<ViewTab[]>([])
// activeViewTabId 现在是「聚焦 pane 的 activeViewTabId」投影（真身在 panes.ts）；从这里
// re-export 保持既有 import 路径。activeViewTab（解出真正的 ViewTab 对象）留在本模块，因为
// 它要查 viewTabs 数组。
export { activeViewTabId }

export const activeViewTab = computed<ViewTab | null>(() =>
  viewTabs.value.find(t => t.uiId === activeViewTabId.value) ?? null,
)

/** 在 view tab 自己的 pane 里激活它：露出 view 层、指向该 tab、聚焦该 pane。 */
function activateViewTabInPane(tab: ViewTab) {
  let pane = panes.get(tab.paneId)
  // 兜底：pane 不存在，或恢复后 paneId 撞到了别的项目的格子（id 每次启动重排）——
  // 一律回落到本项目聚焦格子，避免 tab 落进错误的 pane。
  if (!pane || pane.agent !== tab.agent || pane.projectKey !== tab.projectKey) {
    tab.paneId = ensureLayout(tab.agent, tab.projectKey).focusedPaneId
    pane = panes.get(tab.paneId)
  }
  if (pane) {
    pane.activeUiId = null
    pane.activeViewTabId = tab.uiId
    focusPane(pane.id)
  }
}

let _suppressActivate = false

export function suppressActivation(fn: () => void) {
  _suppressActivate = true
  try { fn() } finally { _suppressActivate = false }
}

export function createViewTab(partial: Partial<ViewTab> & Pick<ViewTab, 'type' | 'agent' | 'projectKey'>): ViewTab {
  const uiId = nextViewTabId++
  const tab: ViewTab = {
    uiId,
    title: '',
    session: null,
    loadingMsgs: false,
    lastShownAt: 0,
    piTree: null,
    piLeafId: null,
    piHasOlder: false,
    piOlderCursor: null,
    piLoadingOlder: false,
    piMessageCount: 0,
    piStats: null,
    chatSession: null,
    lastViewedChatTurnStartedAt: 0,
    lastViewedChatErrorKey: null,
    sourceSession: null,
    liveTailing: false,
    liveFadeTimer: 0,
    trashAgent: null,
    importedAgent: null,
    gitCwd: null,
    gitRef: null,
    gitSelectedPath: null,
    ...partial,
    // paneId 放在 spread 之后并带兜底：恢复旧数据（无 paneId）或 partial 显式传了 undefined 时，
    // 仍回落到本项目聚焦格子，而不是被 undefined 覆盖。
    paneId: partial.paneId ?? ensureLayout(partial.agent, partial.projectKey).focusedPaneId,
    createdAt: partial.createdAt ?? Date.now(),
    // 同样放在 spread 之后：调用方直接带 msgs 建 tab 时（chat 启动失败降级成只读），
    // 这份消息必须打上快照标记并记成「已装载」，否则会被当成壳去重读、甚至被淘汰释放。
    msgs: snapshotMsgs(partial.msgs ?? []),
    msgsLoaded: partial.msgsLoaded ?? partial.msgs !== undefined,
  }
  viewTabs.value.push(tab)
  // Return the reactive proxy, not the plain object, so callers' mutations trigger reactivity
  const proxy = viewTabs.value[viewTabs.value.length - 1]
  if (!_suppressActivate) activateViewTabInPane(proxy)
  return proxy
}

export function findViewTab(predicate: (t: ViewTab) => boolean): ViewTab | undefined {
  return viewTabs.value.find(predicate)
}

/** GUI chat tab 的状态语义与 TUI tab 对齐，但直接使用 chat 会话的权威生命周期。 */
export function viewTabStatusKind(tab: ViewTab, isActive: boolean): TabStatusKind {
  if (tab.type !== 'chat' || !tab.chatSession) return 'none'
  const session = tab.chatSession
  const errorKey = chatErrorKey(session)
  if (errorKey) {
    return !isActive && errorKey !== tab.lastViewedChatErrorKey ? 'error' : 'none'
  }
  if (session.status === 'exited') return 'exited'
  if (session.pendingPermissions.length || session.pendingQuestions.length) return 'blocked'
  if (session.turnState === 'running') return 'working'
  if (
    !isActive &&
    session.lastTurnOutcome === 'completed' &&
    session.turnStartedAt > tab.lastViewedChatTurnStartedAt
  ) return 'done'
  return 'none'
}

function chatErrorKey(session: ChatSession): string | null {
  if (session.status !== 'error' && session.lastTurnOutcome !== 'failed') return null
  return [
    session.chatId ?? '',
    session.turnStartedAt,
    session.lastTurnOutcome ?? '',
    session.errorMessage ?? '',
  ].join('\0')
}

/** 确认已显示的完成/错误状态；运行中切走仍应在后台完成时亮 done。 */
export function markViewTabViewed(tab: ViewTab) {
  const session = tab.chatSession
  if (session) {
    const errorKey = chatErrorKey(session)
    if (errorKey) tab.lastViewedChatErrorKey = errorKey
  }
  if (
    tab.type === 'chat' &&
    session?.turnState === 'idle' &&
    session.lastTurnOutcome === 'completed'
  ) {
    tab.lastViewedChatTurnStartedAt = Math.max(
      tab.lastViewedChatTurnStartedAt,
      session.turnStartedAt,
    )
  }
}

// ======================= 只读 transcript 的装载 / 淘汰 =======================
//
// 一个 session tab 拿着一整份 transcript，codex 的单个会话在本机能到 160 MB。
// tab 按设计「切项目时隐藏但不杀」，所以过去打开过且没关的每个 tab 各自常驻一份，
// 启动时还会把保存的 tab 全部读一遍 —— 攒十几个 tab 就是启动即数 GB。
//
// 现在只有**正在被某个 pane 显示**的 tab 需要 msgs：
//   · 启动恢复只建壳（`msgsLoaded = false`），被显示时才读盘；
//   · 后台 tab 超过闲置时限、或已装载数超过上限时，释放 msgs 变回壳；
//   · 再次显示时重新读盘。只读数据，重读结果与释放前一致，用户只多看到一次 loading。
// chat tab 不参与：它的 msgs 是进程实时推来的，磁盘上没有等价来源，丢了就回不来。

/** 同时保有 msgs 的后台 session tab 上限（正在显示的不计入，也永不淘汰）。 */
export const LOADED_SESSION_TAB_LIMIT = 8
/** 后台 session tab 的闲置释放时限。 */
export const SESSION_TAB_IDLE_MS = 10 * 60 * 1000

/** 整体替换一个 tab 的消息列表。**唯一**的写入口：负责打非响应式快照标记
 *  （见 msgSnapshot.ts）并把 tab 标记为已装载。 */
export function setTabMsgs(tab: ViewTab, msgs: Msg[]) {
  tab.msgs = snapshotMsgs(msgs)
  tab.msgsLoaded = true
}

/** 当前真正被渲染的 view tab id —— 每个 pane 的 active tab。分屏下同时可见多个，
 *  所以「可见」不等于 `activeViewTabId`（那只是**聚焦**格子的投影）。 */
export function visibleViewTabIds(): Set<number> {
  const ids = new Set<number>()
  for (const pane of panes.values()) {
    if (pane.activeViewTabId != null) ids.add(pane.activeViewTabId)
  }
  return ids
}

/** 释放一个后台 session tab 的 msgs，退回「壳」状态。
 *
 *  不动 `loadingMsgs` —— 那个标志的含义是「此刻正有人在读盘」，是 `ensureSessionTabLoaded`
 *  的重入闸门。壳状态由 `msgsLoaded === false` 表达，UI 的 loading 态也看它。 */
function releaseTabMsgs(tab: ViewTab) {
  tab.msgs = snapshotMsgs([])
  tab.msgsLoaded = false
}

/** 刷新可见 tab 的 LRU 时间戳，并释放该释放的后台 tab。返回被释放的 tab id。 */
export function sweepSessionTabs(now = Date.now()): number[] {
  const visible = visibleViewTabIds()
  for (const tab of viewTabs.value) {
    if (visible.has(tab.uiId)) tab.lastShownAt = now
  }
  const candidates = viewTabs.value.filter(
    tab => tab.type === 'session' && tab.msgsLoaded && !visible.has(tab.uiId),
  )
  // 最近显示的排前面；先淘汰最久没看的。
  candidates.sort((a, b) => b.lastShownAt - a.lastShownAt)
  const released: number[] = []
  candidates.forEach((tab, index) => {
    const overLimit = index >= LOADED_SESSION_TAB_LIMIT
    const idle = now - tab.lastShownAt >= SESSION_TAB_IDLE_MS
    if (!overLimit && !idle) return
    releaseTabMsgs(tab)
    released.push(tab.uiId)
  })
  return released
}

export function removeViewTab(uiId: number): Promise<void> {
  const idx = viewTabs.value.findIndex(t => t.uiId === uiId)
  if (idx < 0) return Promise.resolve()
  const tab = viewTabs.value[idx]
  const chatUiId = tab.chatSession?.uiId
  window.clearTimeout(tab.liveFadeTimer)
  viewTabs.value.splice(idx, 1)
  // session 的 msgs 可能是几 MB 的 transcript；先摘 UI 引用，让 tab 立即消失并可回收。
  // chat tab 切到只读后 type 会变成 session，但后台 chatSession 仍在运行，因此释放不能
  // 依赖 tab.type。否则关闭只读 tab 会遗留 app-server，之后恢复同一 thread 就撞 active writer。
  tab.msgs = []
  tab.chatSession = null
  const pane = panes.get(tab.paneId)
  if (pane && pane.activeViewTabId === uiId) {
    // 关闭当前 tab 后，激活同 pane 的上一个 view tab（如有），否则露出主页
    const sameCtx = viewTabs.value.filter(
      t => t.agent === tab.agent && t.projectKey === tab.projectKey && t.paneId === tab.paneId,
    )
    pane.activeViewTabId = sameCtx.length > 0 ? sameCtx[sameCtx.length - 1].uiId : null
  }
  return chatUiId == null ? Promise.resolve() : closeChat(chatUiId)
}

export function setActiveViewTab(uiId: number | null) {
  if (uiId === null) {
    activeViewTabId.value = null
    return
  }
  const tab = viewTabs.value.find(t => t.uiId === uiId)
  if (!tab) return
  activateViewTabInPane(tab)
}

export function visibleViewTabs(agent: Agent, projectKey: string | null): ViewTab[] {
  return viewTabs.value.filter(
    t => t.agent === agent && t.projectKey === (projectKey ?? ''),
  )
}

/** Keep already-open transcript views aligned with a refreshed session list.
 * This is shared by every agent because terminal-side rename updates disk first,
 * then the normal list scanner remains the title authority. */
export function syncSessionViewTitles(
  agent: Agent,
  projectKey: string,
  sessions: SessionMeta[],
): Array<Pick<SessionMeta, 'id' | 'path' | 'title'>> {
  const changed: Array<Pick<SessionMeta, 'id' | 'path' | 'title'>> = []
  for (const tab of viewTabs.value) {
    if (tab.type !== 'session' || tab.agent !== agent || tab.projectKey !== projectKey || !tab.session) {
      continue
    }
    const refreshed = sessions.find(
      session =>
        sessionPathsEqual(session.path, tab.session!.path) ||
        (!!session.id && session.id === tab.session!.id),
    )
    const title = refreshed?.title.trim()
    if (!refreshed || !title || tab.session.title === title) continue
    tab.session = { ...tab.session, title }
    tab.title = title
    changed.push({ id: refreshed.id, path: refreshed.path, title })
  }
  return changed
}

export function closeViewTabsByProject(projectKey: string) {
  const toRemove = viewTabs.value.filter(t => t.projectKey === projectKey)
  for (const t of toRemove) void removeViewTab(t.uiId)
}

/** 合成 key 被并入真实项目时，把挂在旧 key 上的 view tab（会话/聊天/git）迁到新 key，
 *  否则 visibleViewTabs(新 key) 查不到它们 → tab 条从标签栏消失。 */
export function migrateViewTabsProjectKey(oldKey: string, newKey: string) {
  if (oldKey === newKey) return
  for (const tab of viewTabs.value) {
    if (tab.projectKey === oldKey) tab.projectKey = newKey
  }
}

const SAVED_VIEW_TABS_KEY = 'savedViewTabs:v1'

export interface SavedViewTab {
  type: 'session' | 'chat' | 'git'
  agent: Agent
  projectKey: string
  /** 上次退出时所属分屏格子 id；恢复时回落到本项目聚焦格子（见 activateViewTabInPane）。 */
  paneId: number
  title: string
  createdAt: number
  session: SessionMeta | null
  sessionId: string | null
  piLeafId?: string | null
  trashAgent: Agent | null
  importedAgent: Agent | null
  gitCwd?: string | null
  gitRef?: string | null
  gitSelectedPath?: string | null
  isActive?: boolean
}

let _viewTabsRestoreComplete = false
export function markViewTabsRestored() { _viewTabsRestoreComplete = true }

export function persistViewTabs() {
  if (!_viewTabsRestoreComplete) return
  const activePaneTabIds = new Set<number>()
  for (const pane of panes.values()) {
    if (pane.activeViewTabId != null) activePaneTabIds.add(pane.activeViewTabId)
  }
  const items: SavedViewTab[] = viewTabs.value
    .filter(t => (t.type === 'session' && t.session) || t.type === 'chat' || t.type === 'git')
    .map(t => ({
      type: t.type,
      agent: t.agent,
      projectKey: t.projectKey,
      paneId: t.paneId,
      title: t.title,
      createdAt: t.createdAt,
      session: t.session ?? t.sourceSession,
      sessionId: t.chatSession?.sessionId ?? t.session?.id ?? null,
      piLeafId: t.piLeafId,
      trashAgent: t.trashAgent,
      importedAgent: t.importedAgent,
      gitCwd: t.gitCwd,
      gitRef: t.gitRef,
      gitSelectedPath: t.gitSelectedPath,
      isActive: activePaneTabIds.has(t.uiId),
    }))
  try {
    localStorage.setItem(SAVED_VIEW_TABS_KEY, JSON.stringify({
      tabs: items,
      activeIdx: activeViewTabId.value != null
        ? viewTabs.value.findIndex(t => t.uiId === activeViewTabId.value)
        : null,
    }))
  } catch {}
}

export function clearSavedViewTabs() {
  try { localStorage.removeItem(SAVED_VIEW_TABS_KEY) } catch {}
}

export function loadSavedViewTabs(): { tabs: SavedViewTab[]; activeIdx: number | null } {
  try {
    const raw = localStorage.getItem(SAVED_VIEW_TABS_KEY)
    if (!raw) return { tabs: [], activeIdx: null }
    const data = JSON.parse(raw)
    if (!data || !Array.isArray(data.tabs)) return { tabs: [], activeIdx: null }
    const valid = data.tabs.flatMap((t: any): SavedViewTab[] => {
      const agent = normalizeStoredAgent(t?.agent)
      return agent && ((t.type === 'session' && t.session) || t.type === 'chat' || (t.type === 'git' && t.gitCwd))
        ? [{ ...t, agent } as SavedViewTab]
        : []
    })
    const seen = new Set<string>()
    const deduped: SavedViewTab[] = []
    for (let i = valid.length - 1; i >= 0; i--) {
      const t = valid[i]
      const key = `${t.type}:${t.agent}:${t.type === 'git' ? `${t.gitCwd}:${t.title}` : (t.sessionId ?? t.session?.path ?? '')}`
      if (seen.has(key)) continue
      seen.add(key)
      deduped.unshift(t)
    }
    for (let i = 0; i < deduped.length; i++) {
      if (!deduped[i].createdAt) deduped[i].createdAt = i + 1
    }
    return {
      tabs: deduped,
      activeIdx: typeof data.activeIdx === 'number' ? data.activeIdx : null,
    }
  } catch {
    return { tabs: [], activeIdx: null }
  }
}
