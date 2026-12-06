import type { Agent, Faq } from './types'

// Server limits (server/src/types.ts): question <= 300, answer <= 2048 characters, 50 entries per workspace.
export const FAQ_CAP = 50, QUESTION_MAX = 300, ANSWER_MAX = 2048

const AGENT_KEYS: (keyof Agent)[] = ['name', 'business', 'personality', 'languages', 'greeting', 'guidelines', 'escalation', 'voice']

/** Field-by-field compare; `undefined` fields (not yet rendered) are not edits. */
export function agentDirty(saved: Agent, draft: Partial<Agent>): boolean {
  return AGENT_KEYS.some((k) => draft[k] !== undefined && JSON.stringify(draft[k]) !== JSON.stringify(saved[k]))
}

export type AgentErrors = Partial<Record<keyof Agent, string>>
export function validateAgent(a: Partial<Agent>): AgentErrors {
  const e: AgentErrors = {}
  if (!a.name?.trim()) e.name = 'Give the agent a name.'
  if (!a.business?.trim()) e.business = 'Enter the business the agent speaks for.'
  if (!a.greeting?.trim()) e.greeting = 'The agent needs a greeting to open the call.'
  if (!a.languages?.length) e.languages = 'Pick at least one language.'
  return e
}

export type ImportResult = { items: Pick<Faq, 'question' | 'answer'>[]; errors: string[]; overCap: number }

/** One CSV row, quotes and doubled quotes honoured. */
function csvRow(line: string): string[] {
  const out: string[] = []; let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') q = false; else cur += ch }
    else if (ch === '"') q = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

/** "Question | Answer" lines, or CSV "question,answer". Answers may contain commas only when quoted or in pipe form. */
export function parseImport(text: string, existing: number): ImportResult {
  const items: ImportResult['items'] = [], errors: string[] = []
  const room = Math.max(0, FAQ_CAP - existing)
  let overCap = 0
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    let parts: string[]
    if (line.includes('|')) { const at = line.indexOf('|'); parts = [line.slice(0, at), line.slice(at + 1)] }
    else { parts = csvRow(line); if (parts.length > 2) parts = [parts[0], parts.slice(1).join(',')] }
    const [question = '', answer = ''] = parts.map((p) => p.trim())
    const n = i + 1
    if (i === 0 && /^question$/i.test(question) && /^answer$/i.test(answer)) return // CSV header
    if (!question || !answer) return void errors.push(`Line ${n}: needs a question and an answer separated by "|" or a comma.`)
    if (question.length > QUESTION_MAX) return void errors.push(`Line ${n}: question is longer than ${QUESTION_MAX} characters.`)
    if (answer.length > ANSWER_MAX) return void errors.push(`Line ${n}: answer is longer than ${ANSWER_MAX} characters (about 2 KB).`)
    if (items.length >= room) { overCap++; return }
    items.push({ question, answer })
  })
  return { items, errors, overCap }
}
