import { useEffect, useRef } from 'react'
import { registerSiteReloader } from '../services/siteBridge'

// The REAL bball-gm.com, served same-origin through our proxy (vite.config.ts /
// vercel.json). Because it shares our origin, its localStorage is ours to read/write —
// and reloading this frame is how committed chat actions become visible in its UI.
export function SiteFrame() {
  const frameRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    registerSiteReloader(() => {
      // Reload in place, preserving whichever site page the user is on.
      frameRef.current?.contentWindow?.location.reload()
    })
    return () => registerSiteReloader(null)
  }, [])

  return (
    <iframe
      ref={frameRef}
      className="site-frame"
      src="/"
      title="bball-GM — NBA Trade Machine"
    />
  )
}
