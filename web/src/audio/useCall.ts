import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { loadWorklets } from './worklets'
import { Resampler, pcm16ToFloat } from '../lib/pcm'
import { monReducer, emptyMon } from '../lib/transcript'
import { callReducer, initialCall, isActive } from '../lib/callState'
import { wsUrl } from '../lib/api'
import type { ServerEvent } from '../lib/types'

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
  const [state, send] = useReducer(callReducer, initialCall)
  const [elapsed, setElapsed] = useState(0)
  const [mon, dispatch] = useReducer(monReducer, emptyMon)
  const levels = useRef<Levels>({ mic: 0, agent: 0 })
  const r = useRef<{ ws?: WebSocket; ctx?: AudioContext; stream?: MediaStream; cap?: AudioWorkletNode; play?: AudioWorkletNode; rs?: Resampler | null; poll?: number; kill?: number; t0?: number; wrapping?: boolean; done?: boolean; started?: boolean }>({})
  const finished = useRef(onFinished)
  finished.current = onFinished

  const cleanup = useCallback(() => {
    const c = r.current
    clearInterval(c.poll); clearTimeout(c.kill)
    c.stream?.getTracks().forEach((t) => t.stop())
    try { c.cap?.disconnect(); c.play?.disconnect() } catch { /* already gone */ }
    if (c.ctx && c.ctx.state !== 'closed') void c.ctx.close().catch(() => {})
    if (c.ws && c.ws.readyState <= WebSocket.OPEN) c.ws.close()
    r.current = { done: true }
    levels.current = { mic: 0, agent: 0 }
  }, [])

  const finish = useCallback(() => {
    if (r.current.done) return
    cleanup(); send({ type: 'socket-closed', now: Date.now() }); finished.current()
  }, [cleanup])

  const start = useCallback(async () => {
    if (r.current.started && !r.current.done) return
    r.current = { started: true }
    dispatch({ type: 'reset' }); setElapsed(0); send({ type: 'start' })
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch (e) { r.current.done = true; send({ type: 'mic-failed', message: micError(e) }); return }
    if (r.current.done) { stream.getTracks().forEach((t) => t.stop()); return }
    send({ type: 'mic-ok' })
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
      // Agent playback level drives listening <-> agent-speaking (hysteresis lives in the reducer).
      c.poll = window.setInterval(() => {
        send({ type: 'level', level: levels.current.agent, now: Date.now() })
        if (c.t0) setElapsed((Date.now() - c.t0) / 1000)
      }, 150)

      const ws = new WebSocket(wsUrl('/ws/call'))
      ws.binaryType = 'arraybuffer'
      c.ws = ws
      ws.onopen = () => {
        cap.port.onmessage = (e) => {
          levels.current.mic = e.data.level
          if (ws.readyState === WebSocket.OPEN && !c.wrapping) ws.send(e.data.pcm)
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
        const now = Date.now()
        if (ev.type === 'status' && ev.state === 'live' && !c.t0) c.t0 = now
        dispatch({ ...ev, at: c.t0 ? Math.round((now - c.t0) / 1000) : 0 })
        send({ type: 'event', ev, now })
        if (ev.type === 'interrupted') play.port.postMessage({ flush: true })
        else if (ev.type === 'ended') { cleanup(); finished.current() }
      }
      ws.onclose = () => finish()
    } catch (e) {
      cleanup(); send({ type: 'setup-failed', message: `Audio setup failed: ${(e as Error).message}` })
    }
  }, [cleanup, finish])

  const end = useCallback(() => {
    const c = r.current
    if (c.done || c.wrapping) return
    if (c.ws?.readyState === WebSocket.OPEN) {
      c.ws.send(JSON.stringify({ type: 'end' }))
      c.stream?.getTracks().forEach((t) => t.stop())
      c.wrapping = true; send({ type: 'hangup' })
      c.kill = window.setTimeout(finish, 15000) // summary is best-effort
    } else { send({ type: 'hangup' }); finish() }
  }, [finish])

  useEffect(() => () => cleanup(), [cleanup])
  const max = state.maxSeconds
  return { state, active: isActive(state.phase), wrappingUp: state.wrappingUp, mon, levels, start, end, elapsed: max ? Math.min(max, elapsed) : elapsed }
}
