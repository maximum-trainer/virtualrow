#!/usr/bin/env node
// #892 Phase 1 — strict typing ratchet.
//
// Runs `tsc --noEmit -p tsconfig.strict.json` and compares the set of files
// that still produce errors against the allow-list in
// ratchet/strict-typing.json. The ratchet is a floor:
//
//   - A file in the list that still has errors: OK.
//   - A file NOT in the list that has errors: FAIL. Fix it, or (last resort)
//     add it to the list with a comment saying why.
//   - A file in the list that now has NO errors: FAIL. Drop it from the list
//     in the same PR; the gate ratchets toward zero.
//
// Exits 0 on green, 1 otherwise. Called by `npm run verify` and pre-push.

import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ratchetPath = resolve(root, 'ratchet/strict-typing.json')

const ratchet = JSON.parse(readFileSync(ratchetPath, 'utf8'))
const allowed = new Set(ratchet.files)

const result = spawnSync(
  'npx',
  ['tsc', '--noEmit', '-p', 'tsconfig.strict.json'],
  // npx is npx.cmd on Windows, which spawnSync cannot start without a shell;
  // unstarted, tsc prints nothing and every listed file looks strict-clean.
  { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' },
)

// tsc exits non-zero when there are errors; that's expected while the ratchet
// still has entries. We care about which files, not the exit code.
const output = `${result.stdout ?? ''}${result.stderr ?? ''}`

const offenders = new Set()
for (const line of output.split(/\r?\n/)) {
  const m = /^(src\/[^(]+)\(\d+,\d+\): error /.exec(line)
  if (m) offenders.add(m[1])
}

const newOffenders = [...offenders].filter((f) => !allowed.has(f)).sort()
const stale = [...allowed].filter((f) => !offenders.has(f)).sort()

let failed = false

if (newOffenders.length > 0) {
  failed = true
  console.error(
    `\n#892 strict-typing ratchet: ${newOffenders.length} file(s) have new ` +
      `strict-mode errors but are not on the allow-list:`,
  )
  for (const f of newOffenders) console.error(`  + ${f}`)
  console.error(
    `\nFix the errors, or (last resort) add the file to ratchet/strict-typing.json ` +
      `with a comment explaining why. New code must land strict.`,
  )
}

if (stale.length > 0) {
  failed = true
  console.error(
    `\n#892 strict-typing ratchet: ${stale.length} file(s) are on the allow-list ` +
      `but now pass strict mode. Drop them in the same PR — the ratchet only tightens:`,
  )
  for (const f of stale) console.error(`  - ${f}`)
}

if (!failed) {
  const remaining = allowed.size
  console.log(
    `#892 strict-typing ratchet: OK (${remaining} file${remaining === 1 ? '' : 's'} still non-strict).`,
  )
}

process.exit(failed ? 1 : 0)
