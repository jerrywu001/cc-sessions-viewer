<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { convertFileSrc } from '@tauri-apps/api/core'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { t } from '../i18n'
import { elidePath, formatSize } from '../format'
import ConfirmModal from '../modals/ConfirmModal.vue'
import { agentLabel } from '../agentMeta'
import type { Agent, RuntimeDiagnostics, StorageUsageEntry } from '../types'
import {
  codexShowArchivedSessions,
  codexShowInternalSessions,
  lang,
  setCodexShowArchivedSessions,
  setCodexShowInternalSessions,
  setLang,
  setTheme,
  setFontScale,
  applyFontScale,
  fontFamily,
  setFontFamily,
  applyFontFamily,
  setUseExternalTerminal,
  setAutoRestoreTerminalTabs,
  setTerminalApp,
  applyTerminalDefault,
  launchArgs,
  setLaunchArgs,
  theme,
  fontScale,
  useExternalTerminal,
  autoRestoreTerminalTabs,
  terminalApp,
  enabledAgents,
  visibleAgents,
  setAgentEnabled,
  ALL_AGENTS,
  MAX_ENABLED_AGENTS,
  quickOpenTarget,
  setQuickOpenTarget,
  useReclaude,
  setUseReclaude,
  showToolCalls,
  setShowToolCalls,
  showThinking,
  setShowThinking,
  exportShowMessageTime,
  setExportShowMessageTime,
  showChatRail,
  setShowChatRail,
  chatRailCount,
  setChatRailCount,
  chatSpacing,
  setChatSpacing,
  backgroundImagePath,
  backgroundImageOpacity,
  backgroundBorderOpacity,
  backgroundIsVideo,
  setBackgroundImagePath,
  setBackgroundImageOpacity,
  setBackgroundBorderOpacity,
  type Lang,
  type Theme,
  type TerminalApp,
  type QuickOpenTarget,
} from '../settings'
import {
  IconClose,
  IconRefresh,
  IconPencil,
  IconExternalLink,
  IconCheck,
  IconTrash,
  IconChevronDown,
  IconSettings,
  IconSliders,
  IconKeyboard,
  IconDownload,
  IconUpload,
  IconTerminal,
  IconWebhook,
  IconStar,
  IconFileImage,
  IconFolder,
  IconDatabase,
  IconCopy,
  IconPalette,
  IconGithub,
  IconWallet,
  agentIcons,
  terminalIcons,
} from './icons'
import alipayQr from '../assets/alipay.jpg'
import wechatQr from '../assets/wechat.jpg'
import CliEnvironmentCheck from './CliEnvironmentCheck.vue'
import * as api from '../api'
import {
  checkAppUpdate,
  downloadAndInstallUpdate,
  latestVersion,
  openReleasePage,
  relaunchApp,
  updateDownloaded,
  updateDownloading,
  updateInstallError,
  updateProgress,
  updateAvailable,
  updaterUpdate,
} from '../updateCheck'
import {
  refreshTurnHookStatus,
  turnHookStatus,
  turnHookStatusError,
  turnHookStatusLoading,
} from '../turnHookStatus'
import {
  activeDesktopPet,
  desktopPetCatalog,
  desktopPetCatalogError,
  desktopPetCatalogLoading,
  desktopPetCharacter,
  desktopPetEnabled,
  desktopPetSize,
  DESKTOP_PET_MAX_SIZE,
  DESKTOP_PET_MIN_SIZE,
  deleteCustomDesktopPet,
  loadDesktopPetCatalog,
  notifyDesktopPetCharacter,
  notifyDesktopPetSize,
  setDesktopPetEnabled,
  updateDesktopPetWindow,
  type DesktopPetCharacter,
  type DesktopPetDefinition,
} from '../desktopPet'
import DesktopPetFallback from './DesktopPetFallback.vue'
import PetAtlasPlayer from './PetAtlasPlayer.vue'

type SettingsTab = 'general' | 'theme' | 'advanced' | 'storage' | 'hooks' | 'pet' | 'cli' | 'shortcuts' | 'updates'
const SETTINGS_ACTIVE_TAB_KEY = 'settingsActiveTab:v1'

// 左侧导航：图标 + 文案，激活项高亮（参考 Claude 客户端设置面板）。
const navItems = [
  { id: 'general', icon: IconSettings, key: 'settings.tab.general' },
  { id: 'theme', icon: IconPalette, key: 'settings.tab.theme' },
  { id: 'advanced', icon: IconSliders, key: 'settings.tab.advanced' },
  { id: 'storage', icon: IconDatabase, key: 'settings.tab.storage' },
  { id: 'hooks', icon: IconWebhook, key: 'settings.tab.hooks' },
  { id: 'pet', icon: IconStar, key: 'settings.tab.desktopPet' },
  { id: 'cli', icon: IconTerminal, key: 'settings.tab.cli' },
  { id: 'shortcuts', icon: IconKeyboard, key: 'settings.tab.shortcuts' },
  { id: 'updates', icon: IconDownload, key: 'settings.tab.updates' },
] as const

const isMac = /Mac/i.test(navigator.platform)
const isWindows = /Win/i.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl'
const shift = isMac ? '⇧' : 'Shift'
const opt = isMac ? '⌥' : 'Alt'
const sep = isMac ? '' : '+'
const k = (parts: string[]) => parts.join(sep)
const agentToggleDisabled = (agent: Agent) =>
  (enabledAgents.value[agent] && visibleAgents.value.length === 1)
  || (!enabledAgents.value[agent] && visibleAgents.value.length >= MAX_ENABLED_AGENTS)
// 按作用范围和上下文分组展示，避免把只在特定工作区生效的快捷键误标为全局。
const shortcutGroups = [
  {
    title: 'settings.shortcut.groupGlobal',
    items: [
      { key: k([mod, shift, 'F']), label: 'settings.shortcut.globalSearch' },
      { key: k([mod, 'N']), label: 'settings.shortcut.newSession' },
      { key: k([mod, 'T']), label: 'settings.shortcut.newTab' },
      { key: k([mod, 'O']), label: 'settings.shortcut.addFolder' },
      { key: k([mod, 'B']), label: 'settings.shortcut.toggleSidebar' },
      { key: k([mod, shift, 'S']), label: 'settings.shortcut.stats' },
      { key: k([mod, shift, 'T']), label: 'settings.shortcut.trash' },
      { key: k([mod, 'K']), label: 'settings.shortcut.tools' },
      { key: k([mod, shift, 'E']), label: 'settings.shortcut.projectEditor' },
      { key: k([mod, ',']), label: 'settings.shortcut.settings' },
      { key: k([mod, '/']), label: 'settings.shortcut.shortcuts' },
      { key: 'Esc', label: 'settings.shortcut.escape' },
    ],
  },
  {
    title: 'settings.shortcut.groupProjectEditor',
    items: [
      { key: k([mod, shift, 'F']), label: 'settings.shortcut.projectEditorSearch' },
      { key: k([mod, 'P']), label: 'settings.shortcut.quickOpenProjectFile' },
    ],
  },
  {
    title: 'settings.shortcut.groupSession',
    items: [
      { key: k([mod, 'F']), label: 'settings.shortcut.findInSession' },
      { key: k([mod, 'G']), label: 'settings.shortcut.findNext' },
      { key: k([mod, shift, 'G']), label: 'settings.shortcut.findPrev' },
      { key: k([mod, 'W']), label: 'settings.shortcut.closeTab' },
      { key: k([mod, 'R']), label: 'settings.shortcut.renameTab' },
      { key: k([mod, 'E']), label: 'settings.shortcut.exportSession' },
    ],
  },
  {
    title: 'settings.shortcut.groupChat',
    items: [
      { key: k([mod, 'U']), label: 'settings.shortcut.attachFiles' },
      { key: k([mod, 'J']), label: 'settings.shortcut.sideChat' },
      { key: 'Ctrl+S', label: 'settings.shortcut.stashInput' },
      { key: 'Ctrl+Del', label: 'settings.shortcut.deleteLine' },
      { key: 'Shift+Enter', label: 'settings.shortcut.newline' },
    ],
  },
  {
    title: 'settings.shortcut.groupPanes',
    items: [
      { key: k([mod, 'D']), label: 'settings.shortcut.splitRight' },
      { key: k([mod, shift, 'D']), label: 'settings.shortcut.splitDown' },
      { key: k([mod, shift, 'W']), label: 'settings.shortcut.closePane' },
      { key: `${k([mod, opt])} ←↑↓→`, label: 'settings.shortcut.focusPane' },
    ],
  },
]

const props = defineProps<{ initialTab?: SettingsTab }>()
const emit = defineEmits<{
  close: []
  resetSettings: []
  clearTabs: []
  notify: [message: string, error?: boolean]
}>()

function readLastSettingsTab(): SettingsTab {
  const value = localStorage.getItem(SETTINGS_ACTIVE_TAB_KEY)
  return navItems.some((item) => item.id === value) ? value as SettingsTab : 'general'
}

const activeTab = ref<SettingsTab>(props.initialTab ?? readLastSettingsTab())
// 切换左侧导航时，右侧内容回到顶部（否则会沿用上一个 tab 的滚动位置）。
const bodyEl = ref<HTMLElement>()
watch(activeTab, () => {
  localStorage.setItem(SETTINGS_ACTIVE_TAB_KEY, activeTab.value)
  if (bodyEl.value) bodyEl.value.scrollTop = 0
})

const version = ref('—')
const dataDirectory = ref('')
const dataDirectoryError = ref('')
const changingDataDirectory = ref(false)
async function loadDataDirectory() {
  try { dataDirectory.value = await api.dataDirectory(); dataDirectoryError.value = '' }
  catch (error) { dataDirectoryError.value = String(error) }
}
async function chooseDataDirectory() {
  const selected = await openDialog({ directory: true, multiple: false })
  const destination = typeof selected === 'string' ? selected : selected?.[0]
  if (!destination) return
  changingDataDirectory.value = true
  dataDirectoryError.value = ''
  try {
    const previousDirectory = dataDirectory.value
    dataDirectory.value = await api.changeDataDirectory(destination)
    remapBackgroundPath(previousDirectory, dataDirectory.value)
    await refreshBackgroundMedia()
    emit('notify', t('settings.dataDirectory.success'))
  } catch (error) {
    dataDirectoryError.value = String(error)
    emit('notify', t('settings.dataDirectory.fail', { e: String(error) }), true)
  } finally { changingDataDirectory.value = false }
}
async function resetDataDirectory() {
  changingDataDirectory.value = true
  dataDirectoryError.value = ''
  try {
    const previousDirectory = dataDirectory.value
    dataDirectory.value = await api.resetDataDirectory()
    remapBackgroundPath(previousDirectory, dataDirectory.value)
    await refreshBackgroundMedia()
    emit('notify', t('settings.dataDirectory.resetSuccess'))
  } catch (error) {
    dataDirectoryError.value = String(error)
    emit('notify', t('settings.dataDirectory.fail', { e: String(error) }), true)
  } finally { changingDataDirectory.value = false }
}
function remapBackgroundPath(previousDirectory: string, nextDirectory: string) {
  const current = backgroundImagePath.value
  if (!current || !previousDirectory || !nextDirectory) return
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/$/, '')
  const oldRoot = normalize(previousDirectory)
  const currentPath = normalize(current)
  const comparableRoot = isWindows ? oldRoot.toLowerCase() : oldRoot
  const comparablePath = isWindows ? currentPath.toLowerCase() : currentPath
  if (comparablePath === comparableRoot) {
    setBackgroundImagePath(nextDirectory)
  } else if (comparablePath.startsWith(`${comparableRoot}/`)) {
    setBackgroundImagePath(`${normalize(nextDirectory)}${currentPath.slice(oldRoot.length)}`)
  }
}
async function openDataDirectory() {
  if (!dataDirectory.value) return
  try { await api.openPathExternal(dataDirectory.value) }
  catch (error) { emit('notify', String(error), true) }
}

// ============================ 存储与诊断 ============================
// 「app 越用越大」的排查入口：逐项列出本 app 会写到磁盘的位置，能清的给一个清理按钮；
// 下面的运行诊断把两个进程的内存与各常驻缓存摊开，用户一屏截图就能定位到哪一层。

const storageEntries = ref<StorageUsageEntry[]>([])
const storageLoading = ref(false)
const storageError = ref('')
const clearingStorageKey = ref('')
const storageTotal = computed(() =>
  storageEntries.value.reduce((sum, entry) => sum + entry.bytes, 0))
const reclaimableBytes = computed(() =>
  storageEntries.value.reduce((sum, entry) => sum + (entry.clearable ? entry.bytes : 0), 0))

// 配色沿用 /context 卡片那套：能回收的走蓝色族（按占比由大到小），用户自己的素材和日志走
// 中性灰 —— 颜色本身就在说「哪些清得掉、哪些是你的东西」，不用再加一列说明。
const RECLAIMABLE_COLORS = [
  'var(--ctx-blue-1)',
  'var(--ctx-blue-2)',
  'var(--ctx-blue-3)',
  'var(--ctx-blue-4)',
  'var(--ctx-blue-5)',
  'var(--ctx-blue-6)',
]
const KEEP_COLORS = ['var(--ctx-gray-buffer)', 'var(--ctx-gray-deferred)', 'var(--line-strong)']

interface StorageSlice extends StorageUsageEntry {
  color: string
  percent: number
}

/** 按占用从大到小排 —— 排查「谁把磁盘吃了」时，第一行就该是答案。 */
const storageSlices = computed<StorageSlice[]>(() => {
  const total = storageTotal.value
  let reclaimable = 0
  let keep = 0
  return [...storageEntries.value]
    .sort((a, b) => b.bytes - a.bytes)
    .map((entry) => ({
      ...entry,
      percent: total ? (entry.bytes / total) * 100 : 0,
      color: entry.clearable
        ? RECLAIMABLE_COLORS[Math.min(reclaimable++, RECLAIMABLE_COLORS.length - 1)]
        : KEEP_COLORS[Math.min(keep++, KEEP_COLORS.length - 1)],
    }))
})
const storageSegments = computed(() => storageSlices.value.filter((slice) => slice.percent > 0))
// 鼠标停在某一项上时，条形图里其它段淡下去 —— 图例与图形的对应关系不用靠数颜色。
const hoveredStorageKey = ref('')

async function loadStorageUsage() {
  storageLoading.value = true
  try {
    storageEntries.value = await api.storageUsage()
    storageError.value = ''
  } catch (error) {
    storageError.value = String(error)
  } finally {
    storageLoading.value = false
  }
}

// 删了还能长回来的（内容寻址的图片缓存、能重装的宠物图集、只是被截断的日志）直接清；
// 这两项删掉就真没了 —— 回收站清空后会话再也还不回来，附件是用户自己粘进对话的图。
// 确认摩擦按后果给，而不是一刀切：给缓存也套弹窗只会让人养成闭眼点确认的习惯。
const DESTRUCTIVE_STORAGE_KEYS = new Set(['trash', 'attachments'])

const storageConfirm = ref<{ show: boolean; entry: StorageUsageEntry | null }>({
  show: false,
  entry: null,
})
const storageConfirmTitle = computed(() => storageConfirm.value.entry
  ? t('settings.storage.confirm.title', {
      name: t(`settings.storage.item.${storageConfirm.value.entry.key}`),
    })
  : '')
const storageConfirmMessage = computed(() => storageConfirm.value.entry
  ? t(`settings.storage.confirm.${storageConfirm.value.entry.key}`, {
      size: formatSize(storageConfirm.value.entry.bytes),
    })
  : '')

function clearStorageEntry(entry: StorageUsageEntry) {
  if (clearingStorageKey.value) return
  if (DESTRUCTIVE_STORAGE_KEYS.has(entry.key)) {
    storageConfirm.value = { show: true, entry }
    return
  }
  void runClearStorage(entry)
}

function confirmClearStorage() {
  const entry = storageConfirm.value.entry
  storageConfirm.value = { show: false, entry: null }
  if (entry) void runClearStorage(entry)
}

async function runClearStorage(entry: StorageUsageEntry) {
  clearingStorageKey.value = entry.key
  try {
    const freed = await api.clearStorage(entry.key)
    emit('notify', t('settings.storage.cleared', { size: formatSize(freed) }))
    await loadStorageUsage()
  } catch (error) {
    emit('notify', String(error), true)
  } finally {
    clearingStorageKey.value = ''
  }
}

/** 在系统文件管理器里打开这一项。目录还没被创建过时，后端会退到最近存在的祖先。 */
async function revealStorageEntry(entry: StorageUsageEntry) {
  try {
    await api.revealInFinder(entry.path)
  } catch (error) {
    emit('notify', String(error), true)
  }
}

// 保留期：0 = 永久保留。默认 30 天，与后端 `DEFAULT_TRASH_RETENTION_DAYS` 一致 ——
// 这里的初值只在后端应答回来之前显示，取一样的值免得先闪一下「永久」。
const RETENTION_OPTIONS = [0, 7, 30, 90] as const
const trashRetention = ref(30)
const retentionMenuOpen = ref(false)
const retentionWrapEl = ref<HTMLElement>()
const retentionLabel = computed(() =>
  trashRetention.value === 0
    ? t('settings.storage.retention.forever')
    : t('settings.storage.retention.days', { n: trashRetention.value }))

async function pickRetention(days: number) {
  retentionMenuOpen.value = false
  const previous = trashRetention.value
  trashRetention.value = days
  try {
    trashRetention.value = await api.setTrashRetention(days)
  } catch (error) {
    trashRetention.value = previous
    emit('notify', String(error), true)
  }
}

const diagnostics = ref<RuntimeDiagnostics | null>(null)
const diagnosticsLoading = ref(false)

async function loadDiagnostics() {
  diagnosticsLoading.value = true
  try { diagnostics.value = await api.runtimeDiagnostics() }
  catch { diagnostics.value = null }
  finally { diagnosticsLoading.value = false }
}

/** 复制诊断信息：用户反馈问题时直接贴给我们，省掉来回问。 */
async function copyDiagnostics() {
  const data = diagnostics.value
  if (!data) return
  const lines = [
    `app v${version.value}`,
    `main RSS: ${formatSize(data.mainRssBytes)}`,
    `webview RSS: ${formatSize(data.webviewRssBytes)}`,
    `threads: ${data.threads}`,
    `user text cache: ${formatSize(data.userTextCacheBytes)}`,
    `usage cache: ${data.usageCacheEntries}`,
    `scan cache: ${data.scanCacheEntries}`,
    `watch map: ${data.watchMapEntries}`,
    `chats: ${data.activeChats}`,
    `turn tasks: ${data.desktopTasks}`,
    `image cache: ${formatSize(data.imageCacheBytes)}`,
    `attachments: ${formatSize(data.attachmentsBytes)}`,
    `trash: ${formatSize(data.trashBytes)}`,
  ]
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    emit('notify', t('settings.diagnostics.copied'))
  } catch (error) {
    emit('notify', String(error), true)
  }
}

// 后端在主进程 / 渲染进程 RSS 超过 4 GB 时往 diagnostics.log 记 warn，这里就拿这条线当满格：
// 单看「79.5 MB」说明不了任何事，「离告警线还有 2%」才是用户要的那个判断。
const RSS_WARN_BYTES = 4 * 1024 * 1024 * 1024
const RSS_WARN_LABEL = '4 GB'

function memoryCard(key: string, bytes: number) {
  const percent = Math.min(100, (bytes / RSS_WARN_BYTES) * 100)
  return {
    key,
    known: bytes > 0,
    value: bytes ? formatSize(bytes) : '—',
    // 再小也留一截可见的填充，否则空条看着像是没读到数
    width: bytes ? Math.max(percent, 1.5) : 0,
    percentLabel: percent < 1 ? '<1' : String(Math.round(percent)),
    level: percent >= 75 ? 'high' : percent >= 40 ? 'warn' : 'ok',
  }
}

const memoryCards = computed(() => {
  const data = diagnostics.value
  if (!data) return []
  return [memoryCard('mainRss', data.mainRssBytes), memoryCard('webviewRss', data.webviewRssBytes)]
})

/** 剩下的都是「条数 / 个数」，做成小方块比堆成九行表格好读。 */
const statTiles = computed(() => {
  const data = diagnostics.value
  if (!data) return []
  return [
    { key: 'threads', value: String(data.threads) },
    { key: 'userTextCache', value: formatSize(data.userTextCacheBytes) },
    { key: 'usageCache', value: String(data.usageCacheEntries) },
    { key: 'scanCache', value: String(data.scanCacheEntries) },
    { key: 'watchMap', value: String(data.watchMapEntries) },
    { key: 'activeChats', value: String(data.activeChats) },
    { key: 'desktopTasks', value: String(data.desktopTasks) },
  ]
})

// 只在真正打开这一页时才去读盘 / 数进程 —— 这些查询要遍历目录、要 fork `ps`。
watch(activeTab, (tab) => {
  if (tab !== 'storage') return
  void loadStorageUsage()
  void loadDiagnostics()
  api.trashRetention().then((days) => { trashRetention.value = days }).catch(() => {})
}, { immediate: true })
const updateMsg = ref('')
const checking = ref(false)
const installingTurnHooks = ref(false)
const hookResetConfirm = ref(false)
const turnHooksMsg = ref('')
const hookOpenError = ref('')
const turnHooksEnabled = computed(() => turnHookStatus.value?.enabled ?? false)
const turnHookAgents = computed(() => {
  const definitions = [
    {
      id: 'claude' as const,
      label: 'Claude Code',
      events: ['UserPromptSubmit', 'Stop', 'StopFailure', 'Notification', 'PermissionRequest'],
    },
    {
      id: 'codex' as const,
      label: 'Codex',
      events: ['UserPromptSubmit', 'Stop', 'PermissionRequest'],
    },
    {
      id: 'agy' as const,
      label: 'AGY · Antigravity CLI',
      events: ['PreInvocation', 'Stop'],
    },
    {
      id: 'grok' as const,
      label: 'Grok Build',
      events: ['UserPromptSubmit', 'Stop', 'StopFailure', 'StopCancelled', 'Notification:idle_prompt', 'Notification:permission_prompt'],
    },
    {
      id: 'kimicode' as const,
      label: 'Kimi Code',
      events: ['TurnStarted', 'Stop', 'StopFailure', 'PermissionRequest', 'Interrupt'],
    },
    {
      id: 'pi' as const,
      label: 'Pi',
      events: ['before_agent_start', 'agent_start', 'agent_end', 'agent_settled'],
    },
    {
      id: 'omp' as const,
      label: 'Oh My Pi',
      events: ['before_agent_start', 'agent_start', 'agent_end', 'agent_settled'],
    },
  ]
  return definitions.map((definition) => {
    const status = turnHookStatus.value?.[definition.id]
    return {
      ...definition,
      icon: agentIcons[definition.id],
      installed: status?.installed ?? false,
      configPath: status?.configPath ?? '',
      trackingEvents: status?.events
        ?? definition.events.map((name) => ({ name, installed: false })),
      hooks: status?.hooks ?? [],
    }
  })
})
const configuredHookFiles = computed(() =>
  turnHookAgents.value.filter((agent) => agent.configPath && agent.hooks.length > 0),
)
const desktopPetBusy = ref(false)
const desktopPetError = ref('')
const codexDesktopPets = computed(() =>
  desktopPetCatalog.value?.pets.filter((pet) => pet.source === 'codex') ?? [],
)
const customDesktopPets = computed(() =>
  desktopPetCatalog.value?.pets.filter((pet) => pet.source === 'custom') ?? [],
)
type DesktopPetCatalogTab = 'codex' | 'custom'
const desktopPetCatalogTab = ref<DesktopPetCatalogTab>(
  desktopPetCharacter.value.startsWith('custom:') ? 'custom' : 'codex',
)
const visibleDesktopPets = computed(() =>
  desktopPetCatalogTab.value === 'codex' ? codexDesktopPets.value : customDesktopPets.value,
)

const desktopPetUrl = (pet: DesktopPetDefinition) => convertFileSrc(pet.spritesheetPath)

async function refreshDesktopPets() {
  desktopPetError.value = ''
  try {
    await loadDesktopPetCatalog()
  } catch (error) {
    desktopPetError.value = t('settings.desktopPet.actionFail', { e: String(error) })
  }
}

async function toggleDesktopPet() {
  const enabled = !desktopPetEnabled.value
  desktopPetBusy.value = true
  desktopPetError.value = ''
  try {
    await updateDesktopPetWindow(enabled)
    setDesktopPetEnabled(enabled)
  } catch (error) {
    desktopPetError.value = t('settings.desktopPet.actionFail', { e: String(error) })
  } finally {
    desktopPetBusy.value = false
  }
}

function onDesktopPetSizeInput(event: Event) {
  void notifyDesktopPetSize(Number((event.target as HTMLInputElement).value))
}

async function chooseDesktopPet(character: DesktopPetCharacter) {
  desktopPetError.value = ''
  desktopPetCatalogTab.value = character.startsWith('custom:') ? 'custom' : 'codex'
  try {
    await notifyDesktopPetCharacter(character)
  } catch (error) {
    desktopPetError.value = t('settings.desktopPet.actionFail', { e: String(error) })
  }
}

async function deleteCustomPet(pet: DesktopPetDefinition) {
  if (!window.confirm(t('settings.desktopPet.deleteConfirm', { name: pet.displayName }))) return

  desktopPetError.value = ''
  const deletedActivePet = desktopPetCharacter.value === pet.key
  try {
    await deleteCustomDesktopPet(pet.id)
    const catalog = await loadDesktopPetCatalog()
    if (deletedActivePet) {
      const fallback = catalog.pets.find((candidate) => candidate.source === 'codex') ?? catalog.pets[0]
      if (fallback) {
        desktopPetCatalogTab.value = fallback.source === 'custom' ? 'custom' : 'codex'
        await notifyDesktopPetCharacter(fallback.key)
      }
    }
  } catch (error) {
    desktopPetError.value = t('settings.desktopPet.deleteFail', {
      name: pet.displayName,
      e: String(error),
    })
  }
}

function openMoreDesktopPets() {
  void api.openUrl('https://petdex.dev/').catch((error) => {
    desktopPetError.value = t('settings.desktopPet.actionFail', { e: String(error) })
  })
}

async function openDesktopPetDirectory() {
  desktopPetError.value = ''
  try {
    const catalog = desktopPetCatalog.value ?? await loadDesktopPetCatalog()
    await api.openPathExternal(catalog.customDirectory)
  } catch (error) {
    desktopPetError.value = t('settings.desktopPet.actionFail', { e: String(error) })
  }
}

watch(activeTab, (tab) => {
  if (tab === 'pet' && !desktopPetCatalog.value && !desktopPetCatalogLoading.value) {
    void refreshDesktopPets()
  }
}, { immediate: true })

async function openHookConfig(path: string) {
  hookOpenError.value = ''
  try {
    await api.openPathExternal(path)
  } catch (error) {
    hookOpenError.value = t('settings.hooks.openFail', { e: String(error) })
  }
}

const reclaudeInstalled = ref(false)
const reclaudeRunning = ref(false)

// custom dropdown state
const langMenuOpen = ref(false)
const themeMenuOpen = ref(false)
const terminalMenuOpen = ref(false)
const langWrapEl = ref<HTMLElement>()
const themeWrapEl = ref<HTMLElement>()
const terminalWrapEl = ref<HTMLElement>()

const isMacOS = /Mac/i.test(navigator.platform)
const availableTerminals = ref<string[]>([])
type TermOpt = { v: TerminalApp; key: string }
const terminalOptions = computed<TermOpt[]>(() => {
  const base: TermOpt[] = [{ v: 'terminal', key: 'settings.terminalApp.terminal' }]
  if (availableTerminals.value.includes('cmux'))
    base.push({ v: 'cmux', key: 'settings.terminalApp.cmux' })
  if (availableTerminals.value.includes('iterm2'))
    base.push({ v: 'iterm2', key: 'settings.terminalApp.iterm2' })
  if (availableTerminals.value.includes('ghostty'))
    base.push({ v: 'ghostty', key: 'settings.terminalApp.ghostty' })
  if (availableTerminals.value.includes('warp'))
    base.push({ v: 'warp', key: 'settings.terminalApp.warp' })
  return base
})
const currentTerminalLabel = computed(() => {
  const o = terminalOptions.value.find(o => o.v === terminalApp.value)
  return o ? t(o.key) : terminalApp.value
})

function pickLang(v: Lang) {
  setLang(v)
  langMenuOpen.value = false
}
function pickTheme(v: Theme) {
  setTheme(v)
  themeMenuOpen.value = false
}
function pickTerminal(v: TerminalApp) {
  setTerminalApp(v)
  terminalMenuOpen.value = false
}
function onDocClick(e: MouseEvent) {
  if (langMenuOpen.value && langWrapEl.value && !langWrapEl.value.contains(e.target as Node))
    langMenuOpen.value = false
  if (themeMenuOpen.value && themeWrapEl.value && !themeWrapEl.value.contains(e.target as Node))
    themeMenuOpen.value = false
  if (terminalMenuOpen.value && terminalWrapEl.value && !terminalWrapEl.value.contains(e.target as Node))
    terminalMenuOpen.value = false
  if (retentionMenuOpen.value && retentionWrapEl.value && !retentionWrapEl.value.contains(e.target as Node))
    retentionMenuOpen.value = false
}
onMounted(() => document.addEventListener('click', onDocClick, true))
onUnmounted(() => {
  document.removeEventListener('click', onDocClick, true)
  applyFontScale()
  applyFontFamily()
})

onMounted(async () => {
  await loadDataDirectory()
  try {
    version.value = await api.appVersion()
  } catch {
    /* ignore */
  }
  if (isMacOS) {
    try {
      const detected = await api.detectTerminals()
      availableTerminals.value = detected
      applyTerminalDefault(detected)
    } catch {
      /* ignore */
    }
  }
  if (updateAvailable.value && latestVersion.value) {
    updateMsg.value = t('settings.updateAvailable', {
      v: latestVersion.value,
      cur: version.value,
    })
  }
  try {
    const info = await api.reclaudeInfo()
    reclaudeInstalled.value = info.installed
    reclaudeRunning.value = info.daemonRunning
    if (!info.installed && useReclaude.value) setUseReclaude(false)
  } catch {
    /* ignore */
  }
})

const langOptions: { v: Lang; key: string }[] = [
  { v: 'en', key: 'settings.lang.en' },
  { v: 'zh', key: 'settings.lang.zh' },
  { v: 'zh-TW', key: 'settings.lang.zhTw' },
  { v: 'ja', key: 'settings.lang.ja' },
]
type ThemeOpt = { v: Theme; key: string }
const themeOptions: ThemeOpt[] = [
  { v: 'light', key: 'settings.theme.light' },
  { v: 'dark', key: 'settings.theme.dark' },
  { v: 'system', key: 'settings.theme.system' },
  { v: 'codex', key: 'settings.theme.codex' },
  { v: 'dracula', key: 'settings.theme.dracula' },
]

function onFontSlider(e: Event) {
  setFontScale(Number((e.target as HTMLInputElement).value))
}

function onChatSpacingSlider(e: Event) {
  setChatSpacing(Number((e.target as HTMLInputElement).value))
}

function onChatRailCountSlider(e: Event) {
  setChatRailCount(Number((e.target as HTMLInputElement).value))
}

function onBackgroundImageOpacitySlider(e: Event) {
  setBackgroundImageOpacity(Number((e.target as HTMLInputElement).value))
}

function onBackgroundBorderOpacitySlider(e: Event) {
  setBackgroundBorderOpacity(Number((e.target as HTMLInputElement).value))
}

const backgroundImageError = ref('')
const backgroundMediaSuccess = ref('')
const backgroundMedia = ref<api.BackgroundMedia[]>([])
const backgroundMediaLoading = ref(false)
const backgroundMediaExporting = ref(false)
const backgroundImageUrl = computed(() =>
  backgroundImagePath.value ? convertFileSrc(backgroundImagePath.value) : '',
)
const backgroundImageName = computed(() =>
  (backgroundImagePath.value?.split(/[\\/]/).pop() || '')
    .replace(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}--/i, ''),
)
const isSelectedBackgroundMedia = (media: api.BackgroundMedia) => media.path === backgroundImagePath.value
const isBackgroundVideo = (media: api.BackgroundMedia) => media.path.toLowerCase().endsWith('.mp4')

async function refreshBackgroundMedia() {
  if (backgroundMediaLoading.value) return
  backgroundMediaLoading.value = true
  try {
    backgroundMedia.value = await api.listBackgroundMedia()
  } catch (error) {
    backgroundImageError.value = t('settings.backgroundImage.loadFail', { e: String(error) })
  } finally {
    backgroundMediaLoading.value = false
  }
}

async function chooseBackgroundImage() {
  backgroundImageError.value = ''
  backgroundMediaSuccess.value = ''
  try {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: t('settings.backgroundImage.filter'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'mp4'] }],
    })
    const path = typeof selected === 'string' ? selected : selected?.[0]
    if (!path) return
    const media = await api.importBackgroundMedia(path)
    setBackgroundImagePath(media.path)
    backgroundMedia.value = [media, ...backgroundMedia.value.filter((item) => item.id !== media.id)]
  } catch (error) {
    backgroundImageError.value = t('settings.backgroundImage.chooseFail', { e: String(error) })
  }
}

async function openBackgroundMediaDirectory() {
  backgroundImageError.value = ''
  backgroundMediaSuccess.value = ''
  try {
    await api.openPathExternal(await api.backgroundMediaDirectory())
  } catch (error) {
    backgroundImageError.value = t('settings.backgroundImage.openDirectoryFail', { e: String(error) })
  }
}

async function exportBackgroundMedia() {
  if (backgroundMediaExporting.value || !backgroundMedia.value.length) return
  backgroundImageError.value = ''
  backgroundMediaSuccess.value = ''
  try {
    const selected = await openDialog({ directory: true, multiple: false })
    const destination = typeof selected === 'string' ? selected : selected?.[0]
    if (!destination) return
    backgroundMediaExporting.value = true
    const result = await api.exportBackgroundMedia(destination)
    const message = t('settings.backgroundImage.exportSuccess', { n: result.count })
    backgroundMediaSuccess.value = message
    emit('notify', message)
    api.openPathExternal(destination).catch(() => {})
  } catch (error) {
    backgroundImageError.value = t('settings.backgroundImage.exportFail', { e: String(error) })
  } finally {
    backgroundMediaExporting.value = false
  }
}

function removeBackgroundImage() {
  backgroundImageError.value = ''
  backgroundMediaSuccess.value = ''
  setBackgroundImagePath(null)
}

function selectBackgroundMedia(media: api.BackgroundMedia) {
  backgroundImageError.value = ''
  backgroundMediaSuccess.value = ''
  setBackgroundImagePath(media.path)
}

async function deleteBackgroundMedia(media: api.BackgroundMedia) {
  backgroundImageError.value = ''
  backgroundMediaSuccess.value = ''
  try {
    await api.deleteBackgroundMedia(media.id)
    backgroundMedia.value = backgroundMedia.value.filter((item) => item.id !== media.id)
    if (isSelectedBackgroundMedia(media)) setBackgroundImagePath(null)
  } catch (error) {
    backgroundImageError.value = t('settings.backgroundImage.deleteFail', { e: String(error) })
  }
}

watch(activeTab, (tab) => {
  if (tab === 'theme') void refreshBackgroundMedia()
}, { immediate: true })

function onFontFamilyInput(e: Event) {
  setFontFamily((e.target as HTMLInputElement).value.trim())
}

type QuickOpenOpt = { v: QuickOpenTarget; key: string }
const quickOpenOptions: QuickOpenOpt[] = [
  { v: 'session', key: 'settings.quickOpen.session' },
  { v: 'terminal', key: 'settings.quickOpen.terminal' },
  { v: 'chat', key: 'settings.quickOpen.chat' },
]

const currentLangLabel = computed(() => {
  const o = langOptions.find(o => o.v === lang.value)
  return o ? t(o.key) : lang.value
})
const currentThemeLabel = computed(() => {
  const o = themeOptions.find(o => o.v === theme.value)
  return o ? t(o.key) : theme.value
})

async function doCheck() {
  if (checking.value) return
  checking.value = true
  updateMsg.value = t('settings.checking')
  try {
    const r = await checkAppUpdate()
    updateMsg.value = r.hasUpdate
      ? t('settings.updateAvailable', { v: r.latest, cur: r.current })
      : t('settings.upToDate', { v: r.current })
  } catch (e) {
    updateMsg.value = t('settings.updateFail', { e: String(e) })
  } finally {
    checking.value = false
  }
}

async function installUpdate() {
  if (updateDownloading.value) return
  updateMsg.value = t('settings.updateDownloading')
  try {
    await downloadAndInstallUpdate()
    updateMsg.value = t('settings.updateReady')
  } catch (e) {
    updateInstallError.value = String(e)
    updateMsg.value = ''
  }
}

// 更新页底部的两块「支持一下」：给 star 和赞赏各留一个出口，都走系统浏览器。
const REPO_URL = 'https://github.com/jerrywu001/cc-sessions-viewer'
const SPONSORS_URL = 'https://github.com/sponsors/jerrywu001'

const donateCodes = [
  { key: 'wechat', src: wechatQr },
  { key: 'alipay', src: alipayQr },
] as const

function openSupportUrl(url: string) {
  void api.openUrl(url).catch(() => {
    /* ignore */
  })
}

async function runTurnHookInstall() {
  installingTurnHooks.value = true
  turnHooksMsg.value = t('settings.turnStatus.installing')
  try {
    await api.installTurnHooks()
    await refreshTurnHookStatus()
    turnHooksMsg.value = turnHookStatusError.value
      ? t('settings.turnStatus.installFail', { e: turnHookStatusError.value })
      : t('settings.turnStatus.installed')
  } catch (e) {
    turnHooksMsg.value = t('settings.turnStatus.installFail', { e: String(e) })
  } finally {
    installingTurnHooks.value = false
  }
}

function installTurnHooks() {
  if (installingTurnHooks.value || turnHookStatusLoading.value || turnHooksEnabled.value) return
  void runTurnHookInstall()
}

/**
 * 重置 = 把装进去的 hook 全部摘掉，回到没启用过的样子。
 *
 * 改的是各家 agent 的共享配置文件（Claude / Codex / AGY / Grok / Kimi / Pi），
 * 用户自己手写的 hook 后端会原样留下，但这仍然是一次改别人配置的写操作，
 * 所以走二次确认，和存储面板里的清理按钮同一档。
 */
function resetTurnHooks() {
  if (installingTurnHooks.value || turnHookStatusLoading.value) return
  hookResetConfirm.value = true
}

async function confirmResetTurnHooks() {
  hookResetConfirm.value = false
  installingTurnHooks.value = true
  turnHooksMsg.value = t('settings.turnStatus.resetting')
  try {
    await api.uninstallTurnHooks()
    await refreshTurnHookStatus()
    turnHooksMsg.value = turnHookStatusError.value
      ? t('settings.turnStatus.resetFail', { e: turnHookStatusError.value })
      : t('settings.turnStatus.resetDone')
  } catch (e) {
    turnHooksMsg.value = t('settings.turnStatus.resetFail', { e: String(e) })
  } finally {
    installingTurnHooks.value = false
  }
}

async function refreshTurnHooks() {
  if (installingTurnHooks.value || turnHookStatusLoading.value) return
  turnHooksMsg.value = ''
  await refreshTurnHookStatus()
}
</script>

<template>
  <div class="app-overlay">
    <!-- 清理前的二次确认。z-index 比设置弹窗高，叠在它上面（见 style.css 的 .app-overlay-confirm） -->
    <ConfirmModal
      :show="storageConfirm.show"
      :title="storageConfirmTitle"
      :message="storageConfirmMessage"
      :ok-text="t('settings.storage.clear')"
      :danger="true"
      @confirm="confirmClearStorage"
      @cancel="storageConfirm = { show: false, entry: null }"
    />
    <ConfirmModal
      :show="hookResetConfirm"
      :title="t('settings.turnStatus.reset')"
      :message="t('settings.turnStatus.resetConfirm')"
      :ok-text="t('settings.turnStatus.reset')"
      :danger="true"
      @confirm="confirmResetTurnHooks"
      @cancel="hookResetConfirm = false"
    />
    <div class="modal settings-modal">
      <!-- 左侧导航：分组标题 + 图标项，激活项高亮（参考 Claude 客户端设置面板） -->
      <nav class="set-nav">
        <div class="set-nav-group-label">{{ t('settings.title') }}</div>
        <button
          v-for="n in navItems"
          :key="n.id"
          class="set-nav-item"
          :class="{ active: activeTab === n.id }"
          @click="activeTab = n.id"
        >
          <component :is="n.icon" class="set-nav-icon" />
          <span>{{ t(n.key) }}</span>
          <span v-if="n.id === 'updates' && updateAvailable" class="set-nav-dot" aria-hidden="true" />
        </button>
        <!-- 左栏底部：当前 app 版本号（margin-top:auto 顶到底） -->
        <div class="set-nav-version">v{{ version }}</div>
      </nav>

      <button
        class="modal-close"
        v-tooltip="t('common.close')"
        @click="emit('close')"
      >
        <IconClose />
      </button>

      <div ref="bodyEl" class="set-body">
        <template v-if="activeTab === 'general'">
          <!-- 通用：语言及应用级偏好。外观设置独立放到 Appearance 页面。 -->
          <div class="set-group">
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.dataDirectory.title') }}</div>
                <p class="set-row-desc">{{ dataDirectory || t('settings.dataDirectory.unavailable') }}</p>
                <p v-if="dataDirectoryError" class="set-row-desc error">{{ dataDirectoryError }}</p>
              </div>
              <div class="set-row-control set-data-actions">
                <button class="btn set-icon-btn" :disabled="!dataDirectory || changingDataDirectory" v-tooltip="t('settings.dataDirectory.open')" :aria-label="t('settings.dataDirectory.open')" @click="openDataDirectory">
                  <IconFolder />
                </button>
                <button class="btn set-icon-btn" :disabled="changingDataDirectory" v-tooltip="t('settings.dataDirectory.change')" :aria-label="t('settings.dataDirectory.change')" @click="chooseDataDirectory">
                  <IconPencil />
                </button>
                <button class="btn set-icon-btn" :disabled="changingDataDirectory" v-tooltip="t('settings.dataDirectory.reset')" :aria-label="t('settings.dataDirectory.reset')" @click="resetDataDirectory">
                  <IconRefresh />
                </button>
              </div>
            </div>
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.section.lang') }}</div>
              </div>
              <div ref="langWrapEl" class="set-dropdown-wrap set-row-control">
                <button
                  class="set-dropdown-btn"
                  :class="{ active: langMenuOpen }"
                  @click.stop="langMenuOpen = !langMenuOpen; themeMenuOpen = false"
                >
                  <span>{{ currentLangLabel }}</span>
                  <IconChevronDown class="set-dropdown-chev" />
                </button>
                <div v-if="langMenuOpen" class="set-dropdown-menu" role="menu">
                  <button
                    v-for="o in langOptions"
                    :key="o.v"
                    class="set-dropdown-item"
                    :class="{ active: lang === o.v }"
                    role="menuitem"
                    @click.stop="pickLang(o.v)"
                  >
                    <span class="set-dropdown-check"><IconCheck v-if="lang === o.v" /></span>
                    <span>{{ t(o.key) }}</span>
                  </button>
                </div>
              </div>
            </div>

          </div>

          <!-- Agents 显隐 —— 分组标题 + desc 直接显示，下面是每个 agent 的开关 -->
          <div class="set-group">
            <div class="set-group-head">
              <div class="set-group-title">{{ t('settings.section.agents') }}</div>
              <p class="set-group-desc">{{ t('settings.agentsVisibilityDesc') }}</p>
            </div>
            <label
              v-for="a in ALL_AGENTS"
              :key="a"
              class="set-row set-row-clickable"
              :class="{ disabled: agentToggleDisabled(a) }"
              @click.prevent="setAgentEnabled(a, !enabledAgents[a])"
            >
              <div class="set-row-text">
                <div class="set-row-title set-row-title-icon">
                  <component :is="agentIcons[a]" class="set-agent-toggle-icon" />
                  {{ agentLabel(a) }}
                </div>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: enabledAgents[a] }">
                <span class="set-toggle-thumb" />
              </span>
            </label>
          </div>

          <!-- Chat 展示：过程性工具调用默认不占会话空间；文件改动和需要用户确认的卡片始终显示。 -->
          <div class="set-group">
            <div class="set-group-head">
              <div class="set-group-title">{{ t('settings.section.chat') }}</div>
            </div>
            <label class="set-row set-row-clickable" @click.prevent="setShowToolCalls(!showToolCalls)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.showToolCalls') }}</div>
                <p class="set-row-desc">{{ t('settings.showToolCallsDesc') }}</p>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: showToolCalls }">
                <span class="set-toggle-thumb" />
              </span>
            </label>
            <label class="set-row set-row-clickable" @click.prevent="setShowThinking(!showThinking)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.showThinking') }}</div>
                <p class="set-row-desc">{{ t('settings.showThinkingDesc') }}</p>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: showThinking }">
                <span class="set-toggle-thumb" />
              </span>
            </label>
            <label class="set-row set-row-clickable" @click.prevent="setExportShowMessageTime(!exportShowMessageTime)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.exportShowMessageTime') }}</div>
                <p class="set-row-desc">{{ t('settings.exportShowMessageTimeDesc') }}</p>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: exportShowMessageTime }">
                <span class="set-toggle-thumb" />
              </span>
            </label>
            <label class="set-row set-row-clickable" @click.prevent="setShowChatRail(!showChatRail)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.showChatRail') }}</div>
                <p class="set-row-desc">{{ t('settings.showChatRailDesc') }}</p>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: showChatRail }">
                <span class="set-toggle-thumb" />
              </span>
            </label>
            <div class="set-row set-row-nosep">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.chatRailCount') }}</div>
                <p class="set-row-desc">{{ t('settings.chatRailCountDesc') }}</p>
              </div>
              <div class="set-font-slider set-row-control">
                <span class="set-slider-endpoint">21</span>
                <input
                  data-chat-rail-count-slider
                  type="range" min="21" max="71" step="1"
                  :value="chatRailCount"
                  :aria-label="t('settings.chatRailCount')"
                  @input="onChatRailCountSlider"
                  class="set-slider"
                >
                <span class="set-font-value">{{ chatRailCount }}</span>
              </div>
            </div>
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.chatSpacing') }}</div>
                <p class="set-row-desc">{{ t('settings.chatSpacingDesc') }}</p>
              </div>
              <div class="set-font-slider set-row-control">
                <span class="set-slider-endpoint">{{ t('settings.chatSpacingCompact') }}</span>
                <input
                  data-chat-spacing-slider
                  type="range" min="30" max="150" step="2"
                  :value="chatSpacing"
                  :aria-label="t('settings.chatSpacing')"
                  @input="onChatSpacingSlider"
                  class="set-slider"
                >
                <span class="set-font-value">{{ chatSpacing }}%</span>
              </div>
            </div>
          </div>

          <!-- 数据 -->
          <div class="set-group">
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.section.tabs') }}</div>
                <p class="set-row-desc">{{ t('settings.clearTabsDesc') }}</p>
              </div>
              <button class="btn danger set-row-control" @click="emit('clearTabs')">
                {{ t('settings.clearTabs') }}
              </button>
            </div>
          </div>

          <div class="set-group">
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.resetDefaults') }}</div>
                <p class="set-row-desc">{{ t('settings.resetDefaultsDesc') }}</p>
              </div>
              <button
                class="btn danger set-row-control"
                data-reset-settings
                @click="emit('resetSettings')"
              >
                {{ t('settings.resetDefaults') }}
              </button>
            </div>
          </div>
        </template>

        <template v-else-if="activeTab === 'theme'">
          <div class="set-group set-appearance-theme">
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.section.theme') }}</div>
              </div>
              <div ref="themeWrapEl" class="set-dropdown-wrap set-row-control">
                <button
                  class="set-dropdown-btn"
                  :class="{ active: themeMenuOpen }"
                  @click.stop="themeMenuOpen = !themeMenuOpen; langMenuOpen = false"
                >
                  <span class="theme-swatch theme-swatch-sm" :class="`theme-swatch-${theme}`">Aa</span>
                  <span>{{ currentThemeLabel }}</span>
                  <IconChevronDown class="set-dropdown-chev" />
                </button>
                <div v-if="themeMenuOpen" class="set-dropdown-menu" role="menu">
                  <button
                    v-for="o in themeOptions"
                    :key="o.v"
                    class="set-dropdown-item"
                    :class="{ active: theme === o.v }"
                    role="menuitem"
                    @click.stop="pickTheme(o.v)"
                  >
                    <span class="set-dropdown-check"><IconCheck v-if="theme === o.v" /></span>
                    <span class="theme-swatch theme-swatch-sm" :class="`theme-swatch-${o.v}`">Aa</span>
                    <span>{{ t(o.key) }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="set-group set-appearance-font">
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.section.fontSize') }}</div>
              </div>
              <div class="set-font-slider set-row-control">
                <span class="set-font-label set-font-label-sm">A</span>
                <input
                  type="range" min="12" max="18" step="1"
                  :value="fontScale"
                  @input="onFontSlider"
                  class="set-slider"
                >
                <span class="set-font-label set-font-label-lg">A</span>
                <span class="set-font-value">{{ fontScale }}px</span>
              </div>
            </div>
            <div class="set-font-preview" :style="{ fontSize: fontScale + 'px' }">
              {{ t('settings.fontPreview') }}
            </div>

            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.section.fontFamily') }}</div>
              </div>
              <div class="set-row-control">
                <input
                  type="text"
                  class="set-input"
                  :value="fontFamily"
                  :placeholder="t('settings.fontFamilyPlaceholder')"
                  @input="onFontFamilyInput"
                >
              </div>
            </div>
            <div class="set-font-preview" :style="{ fontSize: fontScale + 'px', fontFamily: fontFamily || undefined }">
              {{ t('settings.fontPreview') }}
            </div>
          </div>

          <div class="set-group set-appearance-background">
            <div class="set-row set-background-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.section.backgroundImage') }}</div>
                <p class="set-row-desc">{{ t('settings.backgroundImageDesc') }}</p>
              </div>
              <div v-if="backgroundImagePath" class="set-background-selected set-row-control">
                <video
                  v-if="backgroundIsVideo"
                  class="set-background-thumb"
                  :src="backgroundImageUrl"
                  autoplay
                  loop
                  muted
                  playsinline
                  preload="metadata"
                />
                <img v-else class="set-background-thumb" :src="backgroundImageUrl" alt="">
                <span class="set-background-name" :title="backgroundImagePath">{{ backgroundImageName }}</span>
                <button
                  class="btn set-background-change"
                  type="button"
                  data-background-image-choose
                  @click="chooseBackgroundImage"
                >
                  {{ t('settings.backgroundImage.change') }}
                </button>
                <button
                  class="set-background-remove"
                  type="button"
                  :aria-label="t('settings.backgroundImage.remove')"
                  v-tooltip="t('settings.backgroundImage.remove')"
                  @click="removeBackgroundImage"
                >
                  <IconTrash />
                </button>
              </div>
              <button
                v-else
                class="btn set-row-control"
                type="button"
                data-background-image-choose
                @click="chooseBackgroundImage"
              >
                <IconFileImage />
                {{ t('settings.backgroundImage.choose') }}
              </button>
            </div>
            <div v-if="backgroundImagePath" class="set-row set-background-opacity-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.backgroundImage.opacity') }}</div>
              </div>
              <div class="set-font-slider set-row-control">
                <input
                  data-background-opacity-slider
                  type="range" min="0" max="100" step="1"
                  :value="backgroundImageOpacity"
                  :aria-label="t('settings.backgroundImage.opacity')"
                  @input="onBackgroundImageOpacitySlider"
                  class="set-slider"
                >
                <span class="set-font-value">{{ backgroundImageOpacity }}%</span>
              </div>
            </div>
            <div v-if="backgroundImagePath" class="set-row set-background-opacity-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.backgroundImage.borderOpacity') }}</div>
              </div>
              <div class="set-font-slider set-row-control">
                <input
                  data-background-border-opacity-slider
                  type="range" min="0" max="80" step="1"
                  :value="backgroundBorderOpacity"
                  :aria-label="t('settings.backgroundImage.borderOpacity')"
                  @input="onBackgroundBorderOpacitySlider"
                  class="set-slider"
                >
                <span class="set-font-value">{{ backgroundBorderOpacity }}%</span>
              </div>
            </div>
            <div class="set-background-library">
              <div class="set-background-library-head">
                <span class="set-background-library-title">{{ t('settings.backgroundImage.library') }}</span>
                <button
                  class="set-background-library-export"
                  type="button"
                  data-background-media-export
                  :disabled="backgroundMediaExporting || !backgroundMedia.length"
                  :aria-label="t('settings.backgroundImage.export')"
                  v-tooltip="t('settings.backgroundImage.export')"
                  @click="exportBackgroundMedia"
                >
                  <IconUpload />
                  <span>{{ t('settings.backgroundImage.export') }}</span>
                </button>
                <button
                  class="set-background-library-open"
                  type="button"
                  data-background-media-open-folder
                  :aria-label="t('settings.backgroundImage.openDirectory')"
                  v-tooltip="t('settings.backgroundImage.openDirectory')"
                  @click="openBackgroundMediaDirectory"
                >
                  <IconFolder />
                  {{ t('settings.backgroundImage.openDirectory') }}
                </button>
                <button
                  class="set-background-library-refresh"
                  type="button"
                  :class="{ spinning: backgroundMediaLoading }"
                  :disabled="backgroundMediaLoading"
                  :aria-label="t('settings.desktopPet.refresh')"
                  v-tooltip="t('settings.desktopPet.refresh')"
                  @click="refreshBackgroundMedia"
                >
                  <IconRefresh />
                </button>
              </div>
              <div v-if="backgroundMediaLoading && backgroundMedia.length === 0" class="set-background-library-empty">
                {{ t('common.loading') }}
              </div>
              <div v-else-if="backgroundMedia.length" class="set-background-media-grid">
                <div
                  v-for="media in backgroundMedia"
                  :key="media.id"
                  class="set-background-media-item"
                  :class="{ active: isSelectedBackgroundMedia(media) }"
                >
                  <button
                    class="set-background-media-select"
                    type="button"
                    data-background-media-select
                    :aria-pressed="isSelectedBackgroundMedia(media)"
                    :title="media.name"
                    @click="selectBackgroundMedia(media)"
                  >
                    <video
                      v-if="isBackgroundVideo(media)"
                      :src="convertFileSrc(media.path)"
                      autoplay
                      loop
                      muted
                      playsinline
                      preload="metadata"
                    />
                    <img v-else :src="convertFileSrc(media.path)" alt="">
                    <span v-if="isBackgroundVideo(media)" class="set-background-media-type">MP4</span>
                    <span v-if="isSelectedBackgroundMedia(media)" class="set-background-media-check"><IconCheck /></span>
                    <span class="set-background-media-name">{{ media.name }}</span>
                  </button>
                  <button
                    class="set-background-media-delete"
                    type="button"
                    data-background-media-delete
                    :aria-label="t('settings.backgroundImage.delete')"
                    v-tooltip="t('settings.backgroundImage.delete')"
                    @click.stop="deleteBackgroundMedia(media)"
                  >
                    <IconTrash />
                  </button>
                </div>
              </div>
              <div v-else class="set-background-library-empty">{{ t('settings.backgroundImage.empty') }}</div>
            </div>
            <p v-if="backgroundImageError" class="set-background-error">{{ backgroundImageError }}</p>
            <p v-if="backgroundMediaSuccess" class="set-background-success">{{ backgroundMediaSuccess }}</p>
          </div>
        </template>

        <template v-else-if="activeTab === 'advanced'">
          <!-- 终端 -->
          <div class="set-group">
            <div class="set-group-head">
              <div class="set-group-title">{{ t('settings.section.terminal') }}</div>
            </div>
            <label class="set-row set-row-clickable" @click.prevent="setAutoRestoreTerminalTabs(!autoRestoreTerminalTabs)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.autoRestoreTerminalTabs') }}</div>
                <p class="set-row-desc">{{ t('settings.autoRestoreTerminalTabsDesc') }}</p>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: autoRestoreTerminalTabs }">
                <span class="set-toggle-thumb" />
              </span>
            </label>

            <label class="set-row set-row-clickable" @click.prevent="setUseExternalTerminal(!useExternalTerminal)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.useExternalTerminal') }}</div>
                <p class="set-row-desc">{{ t('settings.terminalDesc') }}</p>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: useExternalTerminal }">
                <span class="set-toggle-thumb" />
              </span>
            </label>

            <div v-if="useExternalTerminal && isMacOS && terminalOptions.length > 1" class="set-row set-row-nosep">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.terminalApp.label') }}</div>
              </div>
              <div ref="terminalWrapEl" class="set-dropdown-wrap set-row-control">
                <button
                  class="set-dropdown-btn"
                  :class="{ active: terminalMenuOpen }"
                  @click.stop="terminalMenuOpen = !terminalMenuOpen; langMenuOpen = false; themeMenuOpen = false"
                >
                  <component :is="terminalIcons[terminalApp]" class="set-terminal-icon" />
                  <span>{{ currentTerminalLabel }}</span>
                  <IconChevronDown class="set-dropdown-chev" />
                </button>
                <div v-if="terminalMenuOpen" class="set-dropdown-menu" role="menu">
                  <button
                    v-for="o in terminalOptions"
                    :key="o.v"
                    class="set-dropdown-item"
                    :class="{ active: terminalApp === o.v }"
                    role="menuitem"
                    @click.stop="pickTerminal(o.v)"
                  >
                    <span class="set-dropdown-check"><IconCheck v-if="terminalApp === o.v" /></span>
                    <component :is="terminalIcons[o.v]" class="set-terminal-icon" />
                    <span>{{ t(o.key) }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- 双击 / 新建快捷键默认打开什么 -->
          <div class="set-group">
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.section.quickOpen') }}</div>
                <p class="set-row-desc">{{ t('settings.quickOpenDesc') }}</p>
              </div>
              <div class="set-segment set-row-control">
                <button
                  v-for="o in quickOpenOptions"
                  :key="o.v"
                  class="set-segment-btn"
                  :class="{ active: quickOpenTarget === o.v }"
                  @click="setQuickOpenTarget(o.v)"
                >
                  {{ t(o.key) }}
                </button>
              </div>
            </div>
          </div>

          <!-- 启动参数 -->
          <div class="set-group">
            <div class="set-group-head">
              <div class="set-group-title">{{ t('settings.launchArgs') }}</div>
              <p class="set-group-desc">{{ t('settings.launchArgsDesc') }}</p>
            </div>
            <div class="set-launch-args">
              <div class="set-launch-args-row" v-for="a in (['claude', 'codex', 'grok', 'kimicode', 'pi', 'omp', 'agy', 'opencode'] as const)" :key="a">
                <component :is="agentIcons[a]" class="set-launch-args-icon" />
                <input
                  class="set-launch-args-input"
                  :value="launchArgs[a]"
                  @input="setLaunchArgs(a, ($event.target as HTMLInputElement).value)"
                  :placeholder="{ claude: '--dangerously-skip-permissions', codex: '--yolo', grok: '--yolo', kimicode: '--yolo', pi: '', omp: '', agy: '--dangerously-skip-permissions', opencode: '--auto' }[a]"
                  spellcheck="false"
                />
                <button
                  v-if="!launchArgs[a]"
                  class="set-launch-args-fill"
                  v-tooltip="t('settings.launchArgsFill')"
                  @click="setLaunchArgs(a, { claude: '--dangerously-skip-permissions', codex: '--yolo', grok: '--yolo', kimicode: '--yolo', pi: '', omp: '', agy: '--dangerously-skip-permissions', opencode: '--auto' }[a])"
                >↵</button>
              </div>
            </div>
          </div>

          <!-- Codex -->
          <div class="set-group">
            <div class="set-group-head">
              <div class="set-group-title">Codex</div>
              <p class="set-group-desc">{{ t('settings.codexVisibilityDesc') }}</p>
            </div>
            <label class="set-row set-row-clickable" @click.prevent="setCodexShowInternalSessions(!codexShowInternalSessions)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.codex.showInternal') }}</div>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: codexShowInternalSessions }">
                <span class="set-toggle-thumb" />
              </span>
            </label>
            <label class="set-row set-row-clickable" @click.prevent="setCodexShowArchivedSessions(!codexShowArchivedSessions)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.codex.showArchived') }}</div>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: codexShowArchivedSessions }">
                <span class="set-toggle-thumb" />
              </span>
            </label>
          </div>

          <!-- ReClaude -->
          <div v-if="reclaudeInstalled" class="set-group">
            <div class="set-group-head">
              <div class="set-group-title">{{ t('settings.section.reclaude') }}</div>
              <p class="set-group-desc">{{ t('settings.reclaude.desc') }}</p>
            </div>
            <label class="set-row set-row-clickable" @click.prevent="setUseReclaude(!useReclaude)">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.reclaude.toggle') }}</div>
                <p v-if="useReclaude && !reclaudeRunning" class="set-row-desc" style="color:var(--danger)">{{ t('settings.reclaude.notRunning') }}</p>
              </div>
              <span class="set-toggle-track set-row-control" :class="{ on: useReclaude }">
                <span class="set-toggle-thumb" />
              </span>
            </label>
          </div>

        </template>

        <template v-else-if="activeTab === 'storage'">
          <!-- 存储占用：一条分段条先回答「谁占的」，下面每一项既是图例也是清理入口。 -->
          <div class="set-group">
            <div class="set-group-head">
              <div class="set-group-title">{{ t('settings.storage.title') }}</div>
              <p class="set-group-desc">{{ t('settings.storage.desc') }}</p>
            </div>

            <p v-if="storageError" class="set-row-desc error">{{ storageError }}</p>

            <div class="set-store-hero">
              <div class="set-store-hero-top">
                <div class="set-store-total">
                  <span class="set-store-total-num">{{ formatSize(storageTotal) }}</span>
                  <span class="set-store-total-cap">
                    {{ t('settings.storage.onDisk') }}
                    <template v-if="reclaimableBytes">
                      · {{ t('settings.storage.reclaimable', { size: formatSize(reclaimableBytes) }) }}
                    </template>
                  </span>
                </div>
                <button
                  class="btn set-icon-btn"
                  :disabled="storageLoading"
                  v-tooltip="t('common.refresh')"
                  :aria-label="t('common.refresh')"
                  @click="loadStorageUsage"
                >
                  <IconRefresh />
                </button>
              </div>
              <div class="set-store-bar">
                <span
                  v-for="slice in storageSegments"
                  :key="slice.key"
                  class="set-store-seg"
                  :class="{ dim: hoveredStorageKey && hoveredStorageKey !== slice.key }"
                  :style="{ width: slice.percent + '%', background: slice.color }"
                  v-tooltip="`${t('settings.storage.item.' + slice.key)} · ${formatSize(slice.bytes)}`"
                  @mouseenter="hoveredStorageKey = slice.key"
                  @mouseleave="hoveredStorageKey = ''"
                />
              </div>
            </div>

            <div class="set-store-list">
              <div
                v-for="slice in storageSlices"
                :key="slice.key"
                class="set-store-item"
                :class="{ dim: hoveredStorageKey && hoveredStorageKey !== slice.key }"
                @mouseenter="hoveredStorageKey = slice.key"
                @mouseleave="hoveredStorageKey = ''"
              >
                <span class="set-store-dot" :style="{ background: slice.color }" />
                <div class="set-store-text">
                  <div class="set-store-name">{{ t(`settings.storage.item.${slice.key}`) }}</div>
                  <div class="set-store-path" v-tooltip="slice.path">{{ elidePath(slice.path) }}</div>
                </div>
                <div class="set-store-metrics">
                  <span class="set-store-bytes">{{ formatSize(slice.bytes) }}</span>
                  <span class="set-store-pct">{{ slice.percent >= 0.5 ? Math.round(slice.percent) + '%' : '—' }}</span>
                </div>
                <button
                  class="btn set-icon-btn set-store-reveal"
                  v-tooltip="t('settings.storage.reveal')"
                  :aria-label="t('settings.storage.reveal')"
                  @click="revealStorageEntry(slice)"
                >
                  <IconFolder />
                </button>
                <button
                  v-if="slice.clearable"
                  class="btn set-icon-btn"
                  :disabled="!slice.bytes || clearingStorageKey === slice.key"
                  v-tooltip="t('settings.storage.clear')"
                  :aria-label="t('settings.storage.clear')"
                  @click="clearStorageEntry(slice)"
                >
                  <IconTrash />
                </button>
                <!-- 用户资产只报大小，占位保持右缘对齐 -->
                <span v-else class="set-store-nobtn" />
              </div>
            </div>
          </div>

          <!-- 回收站保留期。默认「永久保留」，与本次改动之前的行为一致。 -->
          <div class="set-group">
            <div class="set-row">
              <div class="set-row-text">
                <div class="set-row-title">{{ t('settings.storage.retention.title') }}</div>
                <p class="set-row-desc">{{ t('settings.storage.retention.desc') }}</p>
              </div>
              <div ref="retentionWrapEl" class="set-dropdown-wrap set-row-control">
                <button
                  class="set-dropdown-btn"
                  :class="{ active: retentionMenuOpen }"
                  @click.stop="retentionMenuOpen = !retentionMenuOpen"
                >
                  <span>{{ retentionLabel }}</span>
                  <IconChevronDown class="set-dropdown-chev" />
                </button>
                <div v-if="retentionMenuOpen" class="set-dropdown-menu" role="menu">
                  <button
                    v-for="days in RETENTION_OPTIONS"
                    :key="days"
                    class="set-dropdown-item"
                    :class="{ active: trashRetention === days }"
                    role="menuitem"
                    @click.stop="pickRetention(days)"
                  >
                    <span class="set-dropdown-check"><IconCheck v-if="trashRetention === days" /></span>
                    <span>{{ days === 0 ? t('settings.storage.retention.forever') : t('settings.storage.retention.days', { n: days }) }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- 运行诊断：两个进程的内存做成带刻度的卡片，其余计数做成小方块。 -->
          <div class="set-group">
            <div class="set-group-head set-store-head">
              <div>
                <div class="set-group-title">{{ t('settings.diagnostics.title') }}</div>
                <p class="set-group-desc">{{ t('settings.diagnostics.desc') }}</p>
              </div>
              <div class="set-store-actions">
                <button
                  class="btn set-icon-btn"
                  :disabled="diagnosticsLoading"
                  v-tooltip="t('common.refresh')"
                  :aria-label="t('common.refresh')"
                  @click="loadDiagnostics"
                >
                  <IconRefresh />
                </button>
                <button
                  class="btn set-icon-btn"
                  :disabled="!diagnostics"
                  v-tooltip="t('settings.diagnostics.copy')"
                  :aria-label="t('settings.diagnostics.copy')"
                  @click="copyDiagnostics"
                >
                  <IconCopy />
                </button>
              </div>
            </div>

            <div class="set-diag-cards">
              <div v-for="card in memoryCards" :key="card.key" class="set-diag-card">
                <div class="set-diag-card-label">{{ t(`settings.diagnostics.${card.key}`) }}</div>
                <div class="set-diag-card-value">{{ card.value }}</div>
                <div class="set-diag-meter">
                  <span class="set-diag-meter-fill" :class="card.level" :style="{ width: card.width + '%' }" />
                </div>
                <div class="set-diag-card-cap">
                  {{ card.known
                    ? t('settings.diagnostics.ofWarn', { pct: card.percentLabel, limit: RSS_WARN_LABEL })
                    : t('settings.diagnostics.unattributed') }}
                </div>
              </div>
            </div>

            <div class="set-diag-tiles">
              <div v-for="tile in statTiles" :key="tile.key" class="set-diag-tile">
                <div class="set-diag-tile-value">{{ tile.value }}</div>
                <div class="set-diag-tile-label">{{ t(`settings.diagnostics.${tile.key}`) }}</div>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="activeTab === 'hooks'">
          <div class="set-hooks-head">
            <h2 class="set-hooks-title">{{ t('settings.hooks.title') }}</h2>
            <p class="set-hooks-desc">{{ t('settings.hooks.desc') }}</p>
          </div>

          <section class="set-hook-tracking-card">
            <div class="set-hook-tracking-head">
              <span class="set-hook-tracking-icon"><IconWebhook /></span>
              <div class="set-hook-tracking-info">
                <div class="set-hook-tracking-title">{{ t('settings.turnStatus.categoryTitle') }}</div>
                <p class="set-hook-tracking-desc">{{ t('settings.turnStatus.desc') }}</p>
              </div>
              <span class="set-hooks-overall" :class="{ enabled: turnHooksEnabled }">
                <span class="set-hooks-overall-dot" />
                {{ turnHookStatusLoading
                  ? t('settings.turnStatus.checking')
                  : turnHooksEnabled
                    ? t('settings.turnStatus.enabled')
                    : t('settings.turnStatus.notEnabled') }}
              </span>
            </div>

            <div class="set-hook-tracking-agents">
              <div
                v-for="hookAgent in turnHookAgents"
                :key="hookAgent.id"
                class="set-hook-tracking-agent"
                :class="{ enabled: hookAgent.installed }"
              >
                <component :is="hookAgent.icon" />
                <span>{{ hookAgent.label }}</span>
                <span class="set-hook-tracking-count">
                  {{ hookAgent.trackingEvents.filter(event => event.installed).length }}/{{ hookAgent.trackingEvents.length }}
                </span>
              </div>
            </div>

            <div class="set-hooks-action">
              <div class="set-hooks-action-text">
                <div class="set-hooks-action-title">
                  {{ turnHooksEnabled
                    ? t('settings.turnStatus.readyTitle')
                    : t('settings.turnStatus.actionTitle') }}
                </div>
                <p class="set-hooks-action-desc" :class="{ error: turnHookStatusError }">
                  {{ turnHookStatusError
                    ? t('settings.turnStatus.detectFail', { e: turnHookStatusError })
                    : turnHooksEnabled
                      ? t('settings.turnStatus.readyDesc')
                      : t('settings.turnStatus.actionDesc') }}
                </p>
                <p v-if="turnHooksMsg" class="set-hooks-action-desc" :class="{ error: turnHookStatusError }">
                  {{ turnHooksMsg }}
                </p>
              </div>
              <div class="set-hooks-action-btns">
              <button
                v-if="turnHooksEnabled"
                class="btn set-icon-btn"
                :disabled="installingTurnHooks || turnHookStatusLoading"
                v-tooltip="t('settings.turnStatus.reset')"
                :aria-label="t('settings.turnStatus.reset')"
                @click="resetTurnHooks"
              >
                <IconTrash />
              </button>
              <button
                class="btn primary set-hooks-enable"
                :class="{ enabled: turnHooksEnabled }"
                :disabled="installingTurnHooks || turnHookStatusLoading || turnHooksEnabled"
                @click="installTurnHooks"
              >
                <IconCheck v-if="turnHooksEnabled" />
                {{ installingTurnHooks
                  ? t('settings.turnStatus.installing')
                  : turnHookStatusLoading
                    ? t('settings.turnStatus.checking')
                    : turnHooksEnabled
                      ? t('settings.turnStatus.enabled')
                      : t('settings.turnStatus.install') }}
              </button>
              </div>
            </div>
          </section>

          <div class="set-hook-list-head">
            <div class="set-hook-list-heading">
              <div>
                <div class="set-hook-list-title">{{ t('settings.hooks.configuredTitle') }}</div>
                <p class="set-hook-list-desc">{{ t('settings.hooks.configuredDesc') }}</p>
              </div>
              <div class="set-hook-list-actions">
                <span class="set-hook-file-count">
                  {{ t('settings.hooks.filesCount', { n: configuredHookFiles.length }) }}
                </span>
                <button
                  type="button"
                  class="set-hook-list-refresh"
                  :class="{ spinning: turnHookStatusLoading }"
                  :disabled="turnHookStatusLoading || installingTurnHooks"
                  :aria-label="t('settings.hooks.refresh')"
                  v-tooltip="t('settings.hooks.refresh')"
                  @click="refreshTurnHooks"
                >
                  <IconRefresh />
                </button>
              </div>
            </div>
            <p v-if="hookOpenError" class="set-hook-list-error">{{ hookOpenError }}</p>
          </div>

          <div class="set-hook-files">
            <button
              v-for="hookAgent in configuredHookFiles"
              :key="hookAgent.id"
              type="button"
              class="set-hook-file"
              :title="hookAgent.configPath"
              @click="openHookConfig(hookAgent.configPath)"
            >
              <span class="set-hook-agent-icon"><component :is="hookAgent.icon" /></span>
              <div class="set-hook-agent-info">
                <div class="set-hook-agent-name">{{ hookAgent.label }}</div>
                <div class="set-hook-config-path">
                  {{ hookAgent.configPath }}
                </div>
              </div>
              <span class="set-hook-file-hooks">{{ t('settings.hooks.count', { n: hookAgent.hooks.length }) }}</span>
              <span class="set-hook-file-open">
                {{ t('settings.hooks.open') }}
                <IconExternalLink />
              </span>
            </button>
            <div v-if="!configuredHookFiles.length" class="set-hook-files-empty">
              {{ turnHookStatusLoading ? t('settings.turnStatus.checking') : t('settings.hooks.empty') }}
            </div>
          </div>
        </template>

        <template v-else-if="activeTab === 'pet'">
          <div class="set-hooks-head">
            <h2 class="set-hooks-title">{{ t('settings.desktopPet.title') }}</h2>
            <p class="set-hooks-desc">{{ t('settings.desktopPet.desc') }}</p>
          </div>

          <section class="set-desktop-pet-card standalone" :class="{ enabled: desktopPetEnabled }">
            <div class="set-desktop-pet-head">
              <span class="set-desktop-pet-preview">
                <PetAtlasPlayer
                  v-if="activeDesktopPet"
                  :src="desktopPetUrl(activeDesktopPet)"
                  state="idle"
                  :sprite-version-number="activeDesktopPet.spriteVersionNumber"
                  :label="activeDesktopPet.displayName"
                  paused
                />
                <DesktopPetFallback
                  v-else
                  state="idle"
                  label="Codex pet"
                  paused
                />
              </span>
              <div class="set-desktop-pet-info">
                <div class="set-desktop-pet-title">{{ t('settings.desktopPet.switchTitle') }}</div>
                <p class="set-desktop-pet-desc">{{ t('settings.desktopPet.switchDesc') }}</p>
              </div>
              <button
                type="button"
                class="set-desktop-pet-toggle"
                :class="{ on: desktopPetEnabled }"
                :disabled="desktopPetBusy"
                :aria-label="t('settings.desktopPet.enable')"
                :aria-pressed="desktopPetEnabled"
                @click="toggleDesktopPet"
              >
                <span />
              </button>
            </div>

            <div class="set-desktop-pet-size">
              <div>
                <strong>{{ t('settings.desktopPet.size') }}</strong>
                <span>{{ desktopPetSize }} px</span>
              </div>
              <input
                type="range"
                :min="DESKTOP_PET_MIN_SIZE"
                :max="DESKTOP_PET_MAX_SIZE"
                :value="desktopPetSize"
                :aria-label="t('settings.desktopPet.size')"
                @input="onDesktopPetSizeInput"
              />
            </div>

            <div class="set-desktop-pet-choice-head">
              <div class="set-desktop-pet-choice-label">{{ t('settings.desktopPet.appearance') }}</div>
              <button
                type="button"
                class="set-desktop-pet-tool"
                :disabled="desktopPetCatalogLoading"
                @click="refreshDesktopPets"
              >
                <IconRefresh />
                {{ t('settings.desktopPet.refresh') }}
              </button>
            </div>

            <div v-if="desktopPetCatalogLoading" class="set-desktop-pet-empty">
              {{ t('settings.desktopPet.loadingPets') }}
            </div>
            <div v-else class="set-desktop-pet-picker">
              <div class="set-desktop-pet-tabs" role="tablist" :aria-label="t('settings.desktopPet.appearance')">
                <button
                  id="desktop-pet-codex-tab"
                  type="button"
                  role="tab"
                  data-desktop-pet-tab="codex"
                  :class="{ active: desktopPetCatalogTab === 'codex' }"
                  :aria-selected="desktopPetCatalogTab === 'codex'"
                  aria-controls="desktop-pet-catalog-panel"
                  @click="desktopPetCatalogTab = 'codex'"
                >
                  <span>{{ t('settings.desktopPet.codexPets') }}</span>
                  <small>{{ codexDesktopPets.length }}</small>
                </button>
                <button
                  id="desktop-pet-custom-tab"
                  type="button"
                  role="tab"
                  data-desktop-pet-tab="custom"
                  :class="{ active: desktopPetCatalogTab === 'custom' }"
                  :aria-selected="desktopPetCatalogTab === 'custom'"
                  aria-controls="desktop-pet-catalog-panel"
                  @click="desktopPetCatalogTab = 'custom'"
                >
                  <span>{{ t('settings.desktopPet.customPets') }}</span>
                  <small>{{ customDesktopPets.length }}</small>
                </button>
              </div>

              <div
                id="desktop-pet-catalog-panel"
                class="set-desktop-pet-tabpanel"
                role="tabpanel"
                :aria-labelledby="`desktop-pet-${desktopPetCatalogTab}-tab`"
              >
                <div v-if="desktopPetCatalogTab === 'custom'" class="set-desktop-pet-panel-tools">
                  <button type="button" class="set-desktop-pet-tool" @click="openMoreDesktopPets">
                    <IconExternalLink />
                    {{ t('settings.desktopPet.downloadMore') }}
                  </button>
                  <button type="button" class="set-desktop-pet-tool" @click="openDesktopPetDirectory">
                    <IconExternalLink />
                    {{ t('settings.desktopPet.openDirectory') }}
                  </button>
                </div>

                <div v-if="visibleDesktopPets.length" class="set-desktop-pet-list">
                  <div
                    v-for="pet in visibleDesktopPets"
                    :key="pet.key"
                    class="set-desktop-pet-character"
                    :class="{ active: desktopPetCharacter === pet.key }"
                  >
                    <button
                      type="button"
                      class="set-desktop-pet-character-select"
                      :aria-label="pet.displayName"
                      :aria-pressed="desktopPetCharacter === pet.key"
                      @click="chooseDesktopPet(pet.key)"
                    >
                      <PetAtlasPlayer
                        class="set-desktop-pet-character-art"
                        :src="desktopPetUrl(pet)"
                        state="idle"
                        :sprite-version-number="pet.spriteVersionNumber"
                        :label="pet.displayName"
                        paused
                      />
                      <span
                        class="set-desktop-pet-character-copy"
                        v-tooltip:bottom="pet.description ?? ''"
                      >
                        <strong>{{ pet.displayName }}</strong>
                        <small v-if="pet.description">{{ pet.description }}</small>
                      </span>
                      <IconCheck
                        v-if="desktopPetCharacter === pet.key"
                        class="set-desktop-pet-character-check"
                      />
                    </button>
                    <button
                      v-if="desktopPetCatalogTab === 'custom'"
                      type="button"
                      class="set-desktop-pet-character-delete"
                      :aria-label="t('settings.desktopPet.delete', { name: pet.displayName })"
                      :title="t('settings.desktopPet.delete', { name: pet.displayName })"
                      @click="deleteCustomPet(pet)"
                    >
                      <IconTrash />
                    </button>
                  </div>
                </div>

                <p v-else class="set-desktop-pet-empty">
                  {{ desktopPetCatalogTab === 'codex'
                    ? t('settings.desktopPet.codexMissing')
                    : t('settings.desktopPet.customEmpty') }}
                </p>
                <code
                  v-if="desktopPetCatalogTab === 'custom' && desktopPetCatalog?.customDirectory"
                  class="set-desktop-pet-path"
                >
                  {{ desktopPetCatalog.customDirectory }}
                </code>
              </div>
            </div>
            <p v-if="desktopPetError || desktopPetCatalogError" class="set-desktop-pet-error">
              {{ desktopPetError || desktopPetCatalogError }}
            </p>
          </section>
        </template>

        <template v-else-if="activeTab === 'cli'">
          <CliEnvironmentCheck />
        </template>

        <template v-else-if="activeTab === 'updates'">
          <div class="set-group">
            <!-- 关于卡：版本/更新状态 + Star 引导两行合在一张卡里 -->
            <div class="set-about-card" :class="{ available: updateAvailable }">
              <div class="set-about-row" :class="{ available: updateAvailable }">
                <span class="set-update-icon">
                  <component :is="updateAvailable ? IconDownload : IconCheck" />
                </span>
                <div class="set-update-info">
                  <div class="set-update-title">
                    {{ updateAvailable
                      ? t('settings.update.newVersion', { v: latestVersion ?? '' })
                      : t('settings.update.upToDateShort') }}
                  </div>
                  <div class="set-update-sub">
                    {{ updateAvailable
                      ? t('settings.update.fromTo', { cur: version, next: latestVersion ?? '' })
                      : t('settings.update.current', { v: version }) }}
                  </div>
                </div>
                <div class="set-update-cta">
                  <button
                    v-if="updateDownloaded"
                    class="btn primary"
                    @click="relaunchApp()"
                  >
                    <IconCheck />
                    {{ t('settings.relaunch') }}
                  </button>
                  <button
                    v-else-if="updaterUpdate"
                    class="btn primary"
                    :disabled="updateDownloading"
                    @click="installUpdate"
                  >
                    <IconRefresh v-if="updateDownloading" />
                    {{ updateDownloading ? t('settings.updateDownloading') : t('settings.installUpdate') }}
                  </button>
                  <button
                    v-else
                    class="btn"
                    :disabled="checking"
                    @click="doCheck"
                  >
                    <IconRefresh v-if="!checking" />
                    {{ checking ? t('settings.checking') : t('settings.checkUpdate') }}
                  </button>
                </div>
              </div>

              <!-- Star 引导：同一张卡的第二行 -->
              <div class="set-about-row">
                <span class="set-support-icon"><IconGithub /></span>
                <div class="set-support-info">
                  <div class="set-support-title">{{ t('settings.support.starTitle') }}</div>
                  <div class="set-support-sub">jerrywu001/cc-sessions-viewer</div>
                </div>
                <button class="btn primary" @click="openSupportUrl(REPO_URL)">
                  <IconStar />
                  {{ t('settings.support.starAction') }}
                </button>
              </div>
            </div>

            <!-- 下载进度条 -->
            <div v-if="updateDownloading && updateProgress !== null" class="set-update-progress">
              <span class="set-update-progress-track">
                <span class="set-update-progress-fill" :style="{ width: updateProgress + '%' }" />
              </span>
              <span class="set-update-progress-pct">{{ updateProgress }}%</span>
            </div>

            <!-- 下载/安装失败（不受 updateAvailable 门控） -->
            <p v-if="updateInstallError && !updateDownloading" class="set-update-status set-update-error">
              {{ t('settings.updateInstallFail', { e: updateInstallError }) }}
            </p>

            <!-- 检查结果（无新版本时显示，如"已是最新"或检查失败原因） -->
            <p v-if="updateMsg && !updateAvailable && !updateDownloading" class="set-update-status">
              {{ updateMsg }}
            </p>

            <!-- 次要操作：查看更新日志 / 手动下载 -->
            <button v-if="updateAvailable" class="set-update-notes" @click="openReleasePage()">
              <IconExternalLink />
              {{ t('settings.viewRelease', { v: latestVersion ?? '' }) }}
            </button>
          </div>

          <!-- 赞赏：标题 + 两张收款码 + Sponsors 出口，收在一张卡里 -->
          <div class="set-donate-card">
            <div class="set-support-title">{{ t('settings.support.donateTitle') }}</div>
            <p class="set-donate-desc">{{ t('settings.support.donateDesc') }}</p>
            <div class="set-donate-codes">
              <figure v-for="code in donateCodes" :key="code.key" class="set-donate-code">
                <img :src="code.src" :alt="t(`settings.support.${code.key}`)" />
                <figcaption>{{ t(`settings.support.${code.key}`) }}</figcaption>
              </figure>
            </div>
            <button class="set-update-notes" @click="openSupportUrl(SPONSORS_URL)">
              <IconWallet />
              {{ t('settings.support.sponsors') }}
            </button>
          </div>
        </template>

        <template v-else>
          <div class="set-shortcuts">
            <div class="set-shortcut-group" v-for="g in shortcutGroups" :key="g.title">
              <div class="set-shortcut-group-title">{{ t(g.title) }}</div>
              <div class="set-shortcut-row" v-for="s in g.items" :key="s.key">
                <span class="set-shortcut-label">{{ t(s.label) }}</span>
                <kbd class="set-shortcut-key">{{ s.key }}</kbd>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
