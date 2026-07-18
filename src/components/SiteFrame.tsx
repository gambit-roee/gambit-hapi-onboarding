import { useEffect, useRef } from 'react'
import { registerSiteReloader } from '../services/siteBridge'
import { registerSiteWindow } from '../services/siteDriver'

// The REAL bball-gm.com, served same-origin through our proxy (vite.config.ts /
// vercel.json). Because it shares our origin, its localStorage is ours to read/write,
// its DOM is ours to drive (siteDriver), and reloading this frame is the fallback way
// to make committed chat actions visible in its UI.
export function SiteFrame() {
  const frameRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    registerSiteReloader(() => {
      // Reload in place, preserving whichever site page the user is on.
      frameRef.current?.contentWindow?.location.reload()
    })
    registerSiteWindow(() => frameRef.current?.contentWindow ?? null)
    return () => {
      registerSiteReloader(null)
      registerSiteWindow(null)
    }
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
