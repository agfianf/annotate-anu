import { readFileSync } from "node:fs"
import path from "path"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The version the app shows. package.json is read when Vite starts, so a running dev server needs a restart after a bump.
const { version } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string }

// Libraries that change rarely get their own files, so shipping an app change does not make every
// browser download React, the canvas engine or the icon set again. Each group is only fetched by
// the routes that import it: `canvas` stays out of the entry page, and `three` loads after the landing page's text.
const vendorGroups = [
  { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 40 },
  { name: 'canvas', test: /node_modules[\\/](konva|react-konva|react-reconciler|its-fine)[\\/]/, priority: 40 },
  { name: 'three', test: /node_modules[\\/]three[\\/]/, priority: 40 },
  { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/](react-router|router-core|history|react-query|query-core|react-store|store)[\\/]/, priority: 30 },
  { name: 'motion', test: /node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/, priority: 30 },
  { name: 'icons', test: /node_modules[\\/]@hugeicons[\\/]/, priority: 30 },
  // What at least three pages share. Without this, a page is made of some fifty files of a few kilobytes, and a browser far from the server fetches only six at a time. The README stays out: several parts of a project show it, and its parser is large.
  { name: 'shared', test: /[\\/]src[\\/](?!components[\\/]ReadmeView)|node_modules[\\/](axios|clsx|tailwind-merge|class-variance-authority|react-hot-toast|zod)[\\/]/, minShareCount: 3, priority: 20 },
]

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    chunkSizeWarningLimit: 1000,
    // Strip console/debugger calls from production bundles only; dev keeps logs.
    // Vite 8 minifies with oxc via rolldown, so this is the rolldown form of the
    // option (the older `esbuild.drop` setting is silently ignored here).
    rolldownOptions: {
      output: {
        codeSplitting: { groups: vendorGroups },
        ...(mode === 'production'
          ? { minify: { compress: { dropConsole: true, dropDebugger: true } } }
          : {}),
      },
    },
  },
}))
