import { useEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'
import type { Levels, Phase } from '../audio/useCall'

const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Canvas orb: inner blob follows agent speech, outer ring follows the mic. Reads levels from a ref (no React renders). */
export default function Orb({ levels, phase, dark }: { levels: MutableRefObject<Levels>; phase: Phase; dark: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const ph = useRef(phase); ph.current = phase
  useEffect(() => {
    const cv = ref.current!; const g = cv.getContext('2d')!
    const dpr = Math.min(devicePixelRatio || 1, 2)
    const css = getComputedStyle(document.documentElement)
    const accent = css.getPropertyValue('--accent').trim() || '#4f46e5'
    const accent2 = css.getPropertyValue('--accent-2').trim() || '#7c3aed'
    let mic = 0, ag = 0, t = 0, raf = 0, last = performance.now()
    const still = reduce()
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt
      const W = cv.clientWidth, H = cv.clientHeight
      if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H)
      const live = ph.current === 'live' || ph.current === 'ending'
      const k = 1 - Math.exp(-dt * 14)
      mic += (Math.min(1, levels.current.mic * 5) - mic) * k
      ag += (Math.min(1, levels.current.agent * 4.5) - ag) * k
      const cx = W / 2, cy = H / 2, base = W * 0.2
      const idle = still ? 0 : Math.sin(t * 1.6) * 0.02 + (live ? 0.02 : 0)
      // outer ring (mic)
      g.lineWidth = 2; g.strokeStyle = accent; g.globalAlpha = 0.25 + mic * 0.5
      g.beginPath(); g.arc(cx, cy, base * 1.75 + mic * W * 0.07, 0, Math.PI * 2); g.stroke()
      g.globalAlpha = 0.12 + mic * 0.3
      g.beginPath(); g.arc(cx, cy, base * 1.5 + mic * W * 0.05, 0, Math.PI * 2); g.stroke()
      // blob (agent)
      const R = base * (1 + idle + ag * 0.55)
      const grad = g.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R * 1.15)
      grad.addColorStop(0, accent2); grad.addColorStop(1, accent)
      g.globalAlpha = live ? 1 : 0.55
      g.fillStyle = grad; g.beginPath()
      const N = 72
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2
        const wob = still ? 0 : (Math.sin(a * 3 + t * 2.2) + Math.sin(a * 5 - t * 1.7) * 0.6) * (0.015 + ag * 0.09 + mic * 0.02)
        const r = R * (1 + wob)
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r
        i ? g.lineTo(x, y) : g.moveTo(x, y)
      }
      g.closePath(); g.fill()
      g.globalAlpha = 0.18; g.fillStyle = '#fff'
      g.beginPath(); g.ellipse(cx - R * 0.28, cy - R * 0.4, R * 0.35, R * 0.18, -0.5, 0, Math.PI * 2); g.fill()
      g.globalAlpha = 1
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [levels, dark])
  return <canvas ref={ref} role="img" aria-label="Live audio level indicator" />
}
