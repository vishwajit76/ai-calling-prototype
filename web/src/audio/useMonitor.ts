import { useEffect, useReducer, useState } from 'react'
import { monReducer, emptyMon } from '../lib/transcript'
import { wsUrl } from '../lib/api'

/** Watches phone/SIP calls for this workspace. Reconnects every 4 s; silent if the server lacks the route. */
export function useMonitor() {
  const [mon, dispatch] = useReducer(monReducer, emptyMon)
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    let ws: WebSocket | undefined, t: number, dead = false
    const open = () => {
      ws = new WebSocket(wsUrl('/ws/monitor'))
      ws.onopen = () => setConnected(true)
      ws.onmessage = (m) => { try { dispatch(JSON.parse(m.data)) } catch { /* ignore */ } }
      ws.onclose = () => { setConnected(false); if (!dead) t = window.setTimeout(open, 4000) }
    }
    open()
    return () => { dead = true; clearTimeout(t); ws?.close() }
  }, [])
  return { mon, connected }
}
