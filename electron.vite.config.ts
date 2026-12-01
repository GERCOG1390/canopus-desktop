import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

// The shipped app carries its JavaScript in the installer: minified, it can't be lifted as readable code
// (names, comments and layout are gone; the behaviour is the same).
const build = { minify: 'esbuild' as const }

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build
  },
  renderer: {
    build,
    resolve: {
      alias: {
        '@i18n': resolve(__dirname, 'src/renderer/src/i18n'),
        '@': resolve(__dirname, 'src/renderer/src')
      }
    },
    // JSX goes through our runtime, which translates text when the UI is in English.
    plugins: [react({ jsxImportSource: '@i18n' })]
  }
})
