import type { Agent } from './types'

export interface AgentCapabilities {
  history: boolean
  terminal: boolean
  guiChat: boolean
  worktree: boolean
  hooks: boolean
  stats: boolean
  pricing: boolean
}

export interface AgentMeta {
  label: string
  shortLabel: string
  cliName: string
  capabilities: AgentCapabilities
}

/**
 * Product-level agent metadata. UI entry points should check capabilities
 * instead of growing another `agent === ...` allowlist. Grok intentionally has
 * history/terminal support but no GUI chat in the current integration.
 */
export const AGENT_META: Record<Agent, AgentMeta> = {
  claude: {
    label: 'Claude Code',
    shortLabel: 'Claude',
    cliName: 'claude',
    capabilities: {
      history: true,
      terminal: true,
      guiChat: true,
      worktree: true,
      hooks: true,
      stats: true,
      pricing: true,
    },
  },
  codex: {
    label: 'Codex',
    shortLabel: 'Codex',
    cliName: 'codex',
    capabilities: {
      history: true,
      terminal: true,
      guiChat: true,
      worktree: true,
      hooks: true,
      stats: true,
      pricing: true,
    },
  },
  agy: {
    label: 'Antigravity CLI',
    shortLabel: 'agy',
    cliName: 'agy',
    capabilities: {
      history: true,
      terminal: true,
      guiChat: false,
      worktree: false,
      hooks: true,
      stats: false,
      pricing: false,
    },
  },
  opencode: {
    label: 'opencode',
    shortLabel: 'opencode',
    cliName: 'opencode',
    capabilities: {
      history: true,
      terminal: true,
      guiChat: false,
      worktree: true,
      hooks: true,
      stats: true,
      pricing: true,
    },
  },
  grok: {
    label: 'Grok Build',
    shortLabel: 'Grok Build',
    cliName: 'grok',
    capabilities: {
      history: true,
      terminal: true,
      guiChat: false,
      worktree: true,
      hooks: true,
      stats: true,
      pricing: true,
    },
  },
  kimicode: {
    label: 'Kimi Code',
    shortLabel: 'Kimi Code',
    cliName: 'kimi',
    capabilities: {
      history: true,
      terminal: true,
      guiChat: false,
      worktree: true,
      hooks: true,
      stats: true,
      pricing: true,
    },
  },
  pi: {
    label: 'Pi',
    shortLabel: 'Pi',
    cliName: 'pi',
    capabilities: {
      history: true,
      terminal: true,
      guiChat: false,
      worktree: true,
      hooks: true,
      stats: true,
      pricing: true,
    },
  },
  // oh-my-pi 是 pi 的 fork：会话格式与能力完全同构，只是数据根在 ~/.omp、二进制叫 omp。
  omp: {
    label: 'Oh My Pi',
    shortLabel: 'OMP',
    cliName: 'omp',
    capabilities: {
      history: true,
      terminal: true,
      guiChat: false,
      worktree: true,
      hooks: true,
      stats: true,
      pricing: true,
    },
  },
}

/** Native Codex still needs its rollout, even when display items survived in
 * thread_history. These virtual records are browse/export-only. */
export function sessionHistoryOnly(agent: Agent, path: string): boolean {
  return agent === 'codex' && path.startsWith('codex://')
}

/** Rename still requires a writable native rollout. Deletion is separate:
 * Codex's trash adapter now snapshots the entire session, including DB rows. */
export function sessionCanManageFile(agent: Agent, path: string): boolean {
  return agent !== 'codex' || (!sessionHistoryOnly(agent, path) && !path.endsWith('.jsonl.zst'))
}

export function sessionCanDelete(agent: Agent, path: string): boolean {
  if (!path) return false
  return agent !== 'codex' || sessionHistoryOnly(agent, path) || /\.jsonl(?:\.zst)?$/.test(path)
}

/** oh-my-pi 复用 pi 的整套会话渲染/分页/分支逻辑：它是 pi 的 fork，JSONL 同构。 */
export function isPiFamily(agent: Agent): boolean {
  return agent === 'pi' || agent === 'omp'
}

export function agentLabel(agent: Agent, long = false): string {
  const meta = AGENT_META[agent]
  return long ? meta.label : meta.shortLabel
}

export function agentSupports(
  agent: Agent,
  capability: keyof AgentCapabilities,
): boolean {
  return AGENT_META[agent].capabilities[capability]
}
