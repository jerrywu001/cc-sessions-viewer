import { describe, expect, it } from 'vitest'
import { AGENT_META, agentLabel, agentSupports, isPiFamily, sessionCanDelete, sessionCanManageFile, sessionHistoryOnly } from '../src/agentMeta'

describe('agent metadata', () => {
  it('treats oh-my-pi as a pi-family agent with the same capabilities', () => {
    expect(isPiFamily('pi')).toBe(true)
    expect(isPiFamily('omp')).toBe(true)
    expect(isPiFamily('claude')).toBe(false)
    expect(AGENT_META.omp.capabilities).toEqual(AGENT_META.pi.capabilities)
    expect(agentLabel('omp')).toBe('OMP')
    expect(AGENT_META.omp.cliName).toBe('omp')
  })

  it('distinguishes readable projected Codex history from natively resumable rollouts', () => {
    expect(sessionHistoryOnly('codex', 'codex://original-id')).toBe(true)
    expect(sessionHistoryOnly('codex', '/sessions/rollout-id.jsonl.zst')).toBe(false)
    expect(sessionHistoryOnly('codex', '/sessions/rollout-id.jsonl')).toBe(false)
    expect(sessionHistoryOnly('pi', 'codex://not-a-codex-record')).toBe(false)
    expect(sessionCanManageFile('codex', 'codex://original-id')).toBe(false)
    expect(sessionCanManageFile('codex', '/sessions/rollout-id.jsonl.zst')).toBe(false)
    expect(sessionCanManageFile('codex', '/sessions/rollout-id.jsonl')).toBe(true)
    expect(sessionCanManageFile('agy', '/logs/transcript_full.jsonl')).toBe(true)
  })

  it('allows complete deletion of every Codex storage format independently of rename/resume', () => {
    for (const path of ['codex://original-id', '/sessions/rollout-id.jsonl.zst', '/sessions/rollout-id.jsonl']) {
      expect(sessionCanDelete('codex', path)).toBe(true)
    }
    expect(sessionCanDelete('codex', '')).toBe(false)
    expect(sessionCanDelete('codex', '/tmp/config.toml')).toBe(false)
    expect(sessionCanDelete('opencode', 'opencode://id')).toBe(true)
  })

  it('defines Grok Build as history-capable but never GUI-chat-capable', () => {
    expect(agentLabel('grok')).toBe('Grok Build')
    expect(AGENT_META.grok.cliName).toBe('grok')
    expect(agentSupports('grok', 'history')).toBe(true)
    expect(agentSupports('grok', 'guiChat')).toBe(false)
    expect(agentSupports('grok', 'worktree')).toBe(true)
    expect(agentSupports('grok', 'stats')).toBe(true)
    expect(agentSupports('grok', 'pricing')).toBe(true)
  })

  it('defines Kimi Code as historical/terminal-capable without GUI chat', () => {
    expect(agentLabel('kimicode')).toBe('Kimi Code')
    expect(AGENT_META.kimicode.cliName).toBe('kimi')
    expect(agentSupports('kimicode', 'history')).toBe(true)
    expect(agentSupports('kimicode', 'terminal')).toBe(true)
    expect(agentSupports('kimicode', 'guiChat')).toBe(false)
    expect(agentSupports('kimicode', 'worktree')).toBe(true)
    expect(agentSupports('kimicode', 'stats')).toBe(true)
    expect(agentSupports('kimicode', 'pricing')).toBe(true)
  })
})
