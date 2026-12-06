import { describe, expect, it } from 'vitest'
import { renderToString } from 'react-dom/server'
import { FeedView } from './Monitor'
import { emptyMon, monReducer } from '../lib/transcript'

describe('timeline rendering', () => {
  it('shows the empty state, or the waiting placeholder during an active empty call (never blank)', () => {
    expect(renderToString(<FeedView mon={emptyMon} empty={<p>EMPTY</p>} />)).toContain('EMPTY')
    const w = renderToString(<FeedView mon={emptyMon} empty={<p>EMPTY</p>} waiting={<p>Waiting for the agent</p>} />)
    expect(w).toContain('Waiting for the agent'); expect(w).not.toContain('EMPTY')
  })
  it('labels events in text, with relative time and simulated badge', () => {
    let m = monReducer(emptyMon, { type: 'transcript', turnId: 'u', role: 'user', text: 'hi', final: true, at: 7, sim: true })
    m = monReducer(m, { type: 'tool', id: 't', name: 'lookup_order', args: { order_id: '12345' }, status: 'ok', result: { found: false }, at: 9 })
    const h = renderToString(<FeedView mon={m} agentName="Aarohi" />)
    for (const s of ['Customer', '+0:07', 'Simulated', 'Order lookup', 'No order 12345', 'Details']) expect(h).toContain(s)
  })
})
