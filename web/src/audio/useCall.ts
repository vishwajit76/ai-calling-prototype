import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { loadWorklets } from './worklets'
import { Resampler, pcm16ToFloat } from '../lib/pcm'
import { monReducer, emptyMon } from '../lib/transcript'
import { wsUrl } from '../lib/api'
import type { ServerEvent } from '../lib/types'

export type Phase = 'idle' | 'connecting' | 'live' | 'ending' | 'ended' | 'error'
export type Levels = { mic: number; agent: number }

export function micError(e: unknown): string {
  const n = (e as DOMException)?.name
  if (!navigator.mediaDevices?.getUserMedia) return 'This browser cannot access the microphone here. Open the page over https or localhost.'
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Microphone access was blocked. Allow it in the address bar, then press Start call again.'
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No microphone was found. Plug one in and try again.'
  if (n === 'NotReadableError') return 'The microphone is in use by another app. Close it and try again.'
  return (e as Error)?.message || 'Could not start the microphone.'
}

export function useCall(onFinished: () => void) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState<string>('')
  const [elapsed, setElapsed] = useState(0)
  const [mon, dispatch] = useReducer(monReducer, emptyMon)
  const levels = useRef<Levels>({ mic: 0, agent: 0 })
  const r = useRef<{ ws?: WebSocket; ctx?: AudioContext; stream?: MediaStream; cap?: AudioWorkletNode; play?: AudioWorkletNode; rs?: Resampler | null; timer?: number; kill?: number; phase: Phase }>({ phase: 'idle' })
  const finished = useRef(onFinished)
  finished.current = onFinished

  const set = (p: Phase) => { r.current.phase = p; setPhase(p) }

  const cleanup = useCallback(() => {
    const c = r.current
    clearInterval(c.timer); clearTimeout(c.kill)
    c.stream?.getTracks().forEach((t) => t.stop())
    try { c.cap?.disconnect(); c.play?.disconnect() } catch { /* already gone */ }
    if (c.ctx && c.ctx.state !== 'closed') void c.ctx.close().catch(() => {})
    if (c.ws && c.ws.readyState <= WebSocket.OPEN) c.ws.close()
    r.current = { phase: c.phase }
    levels.current = { mic: 0, agent: 0 }
  }, [])

  const finish = useCallback((p: Phase) => {
    if (r.current.phase === 'ended' || r.current.phase === 'error' || r.current.phase === 'idle') return
    cleanup(); set(p); finished.current()
  }, [cleanup])

  const start = useCallback(async () => {
    if (r.current.phase === 'connecting' || r.current.phase === 'live') return
    dispatch({ type: 'reset' }); setMessage(''); setElapsed(0); set('connecting')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch (e) { setMessage(micError(e)); set('error'); return }
    const c = r.current
    c.stream = stream
    try {
      const ctx = new AudioContext({ sampleRate: 24000, latencyHint: 'interactive' })
      c.ctx = ctx
      await ctx.resume()
      await loadWorklets(ctx)
      const cap = new AudioWorkletNode(ctx, 'cora-capture', { numberOfOutputs: 1, outputChannelCount: [1] })
      const play = new AudioWorkletNode(ctx, 'cora-play', { numberOfInputs: 0, outputChannelCount: [1] })
      c.cap = cap; c.play = play
      c.rs = ctx.sampleRate === 24000 ? null : new Resampler(24000, ctx.sampleRate)
      const src = ctx.createMediaStreamSource(stream)
      const mute = ctx.createGain(); mute.gain.value = 0
      src.connect(cap); cap.connect(mute); mute.connect(ctx.destination) // keeps the graph pulled; nothing audible
      play.connect(ctx.destination)
      play.port.onmessage = (e) => { levels.current.agent = e.data.level }

      const ws = new WebSocket(wsUrl('/ws/call'))
      ws.binaryType = 'arraybuffer'
      c.ws = ws
      ws.onopen = () => {
        cap.port.onmessage = (e) => {
          levels.current.mic = e.data.level
          if (ws.readyState === WebSocket.OPEN && c.phase !== 'ending') ws.send(e.data.pcm)
        }
      }
      ws.onmessage = (m) => {
        if (typeof m.data !== 'string') {
          let f = pcm16ToFloat(m.data as ArrayBuffer)
          if (c.rs) f = c.rs.process(f)
          play.port.postMessage({ pcm: f }, [f.buffer])
          return
        }
        let ev: ServerEvent
        try { ev = JSON.parse(m.data) } catch { return }
        dispatch(ev)
        if (ev.type === 'session') {
          const max = ev.maxSeconds
          const t0 = Date.now()
          c.timer = window.setInterval(() => setElapsed(Math.min(max || Infinity, (Date.now() - t0) / 1000)), 250)
        } else if (ev.type === 'status') {
          if (ev.state === 'live') set('live')
          else if (ev.state === 'error') { setMessage(ev.message ?? 'The call failed'); r.current.phase = 'error' }
        } else if (ev.type === 'interrupted') {
          play.port.postMessage({ flush: true })
        } else if (ev.type === 'ended') {
          finish(r.current.phase === 'error' ? 'error' : 'ended')
        }
      }
      ws.onerror = () => { if (r.current.phase === 'connecting') setMessage('Could not reach the call server.') }
      ws.onclose = () => {
        if (r.current.phase === 'connecting') { setMessage((m) => m || 'Could not reach the call server.'); finish('error') }
        else finish(r.current.phase === 'error' ? 'error' : 'ended')
      }
    } catch (e) {
      cleanup(); setMessage(`Audio setup failed: ${(e as Error).message}`); set('error')
    }
  }, [cleanup, finish])

  const end = useCallback(() => {
    const c = r.current
    if (c.phase !== 'live' && c.phase !== 'connecting') return
    if (c.ws?.readyState === WebSocket.OPEN) {
      c.ws.send(JSON.stringify({ type: 'end' }))
      c.stream?.getTracks().forEach((t) => t.stop())
      set('ending')
      c.kill = window.setTimeout(() => finish('ended'), 15000) // summary is best-effort
    } else { cleanup(); set('ended'); finished.current() }
  }, [cleanup, finish])

  useEffect(() => () => { r.current.phase = 'idle'; cleanup() }, [cleanup])
  return { phase, message, elapsed, mon, levels, start, end }
}
