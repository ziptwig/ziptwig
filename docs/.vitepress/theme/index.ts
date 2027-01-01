import DefaultTheme from 'vitepress/theme-without-fonts'
import { registerTools } from './webmcp'
import './site.css'

// Reference downloads are produced by the static build, not the dev server.
if (!import.meta.env.SSR && import.meta.env.PROD) {
  registerTools().catch(error => {
    // An embedding site's permissions policy can disable WebMCP.
    if (error.name !== 'SecurityError' && error.name !== 'NotAllowedError') throw error
  })
}

export default DefaultTheme
