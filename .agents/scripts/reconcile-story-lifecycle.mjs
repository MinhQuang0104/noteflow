// Compatibility shim: `reconcile` lives in story-lifecycle.mjs (P6c step 5). Same CLI, same exports.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { runReconcileCli } from './story-lifecycle.mjs'

export { inspectLifecycle, applyLifecycle } from './story-lifecycle.mjs'

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) runReconcileCli(process.argv.slice(2))
