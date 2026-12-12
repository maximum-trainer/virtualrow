import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // Only ever lint what git tracks. Build output, coverage reports and
  // agent worktrees each carry their own copies of the source tree (and their
  // own node_modules), which otherwise land in the problem count and make the
  // CI gate below unmeasurable.
  globalIgnores([
    'dist',
    'build',
    // #542 P0: SvelteKit's generated output and type files (`.svelte-kit/`) are
    // not hand-written source and do not follow the project's lint rules.
    '.svelte-kit',
    'coverage',
    'test-results',
    'playwright-report',
    '.claude',
    'src/wasm-pkg',
    // #588 FR4: StrykerJS sandbox copies the whole tree with `@ts-nocheck`
    // headers; those are tooling-generated and must not be linted.
    '.stryker-tmp',
    'reports',
    // #670: the Cloudflare Worker has its own tsconfig + test runner under
    // workers/api/. Root lint has no @cloudflare/workers-types in scope.
    'workers',
  ]),

  // Baseline for every TypeScript file in the repo, React or not.
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // ESLint 10 added no-useless-assignment to `recommended`. Its 8 existing
      // hits are dead initial stores in BLE parsers and specs, not bugs; held
      // off here so the ESLint 10 bump stays a dependency change. Turn it on
      // in a cleanup PR that removes them.
      'no-useless-assignment': 'off',
      // #892 Phase 1 FR2: no `any`, and `@ts-ignore` must be
      // `@ts-expect-error <reason>` with a real reason.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': false,
          minimumDescriptionLength: 5,
        },
      ],
    },
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },

  // #550 AC6/NFR: on `next/svelte-webgpu` the WebGPU surface lives in
  // `src/lib/renderer/` (the hand-written engine). `@webgpu/types` is allowed
  // there and nowhere else; `three` is forbidden there, which is what makes
  // the engine framework-free.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/renderer/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@webgpu/types',
              message:
                "Import from 'src/lib/renderer/engine/health' or add new types under src/lib/renderer. " +
                '#550 NFR keeps `@webgpu/types` inside the renderer.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'three',
              message:
                "#588 FR1: three.js was dropped at the WebGPU cutover. Port the math you need into src/lib/renderer/math instead of importing three.",
            },
          ],
          patterns: ['three/*'],
        },
      ],
    },
  },

  // #1121 FR5 — `PM5Data` is the raw wire frame from the BLE/FTMS adapters.
  // Every other consumer (progression, HUD, ghost gap, FIT sampler) sees the
  // session-relative `RowReading` instead. Enforced here so a later change
  // that quietly reaches into the raw frame from a UI or domain file fails
  // the lint rather than silently re-introducing the offset bugs.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      // Adapters are where PM5Data lives; the normaliser consumes it there.
      'src/lib/adapters/**',
      // The type itself and the simulator services it crosses.
      'src/lib/types/**',
      // The ride-session store subscribes to the BLE adapter's `data` event,
      // which is typed `unknown`; it narrows to PM5Data at the subscription
      // seam, then normalises with the service's own normaliser before
      // forwarding anything a consumer reads.
      'src/lib/ui/rideSession.svelte.ts',
      // Tests under src/__tests__/ hand PM5Data fixtures to the service and
      // the simulator; a test can exercise the whole adapter boundary.
      'src/__tests__/**',
      '**/__tests__/**',
      // Vendored legacy / debug / device panels that display raw device frames.
      'src/lib/vendor/**',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '../types/index',
              importNames: ['PM5Data'],
              message:
                '#1121 FR5: use `RowReading` from src/lib/domain/rowReading. PM5Data is confined to src/lib/adapters/.',
            },
            {
              name: '../types',
              importNames: ['PM5Data'],
              message:
                '#1121 FR5: use `RowReading` from src/lib/domain/rowReading. PM5Data is confined to src/lib/adapters/.',
            },
            {
              name: '../../types/index',
              importNames: ['PM5Data'],
              message:
                '#1121 FR5: use `RowReading` from src/lib/domain/rowReading. PM5Data is confined to src/lib/adapters/.',
            },
            {
              name: '../../lib/types/index',
              importNames: ['PM5Data'],
              message:
                '#1121 FR5: use `RowReading` from src/lib/domain/rowReading. PM5Data is confined to src/lib/adapters/.',
            },
          ],
        },
      ],
    },
  },

  // A spec that imports the base `test` is a spec whose renderer can die
  // without anyone noticing.
  //
  // playwright/fixtures/crash-watch.ts wraps `test` with a guard that fails a
  // test whose page crashed, or whose tab was killed and reloaded without a
  // page-hide — the #301 shape, which raises no `crash` event at all. It is an
  // auto fixture, so a spec gets it by importing from there and nowhere else;
  // it re-exports everything else Playwright offers, so that is one import
  // line rather than two.
  //
  // A rule rather than a convention because the failure is silent: the suite
  // stays green either way, which is exactly the problem (#310).
  {
    files: ['playwright/tests/**/*.spec.ts'],
    ignores: [
      'playwright/tests/crash-detection.spec.ts',
      // #473 Phase 2: seeds a sessionStorage telemetry log with the "run-start
      // without page-hide" shape, which is exactly what crash-watch flags as a
      // crash — using the fixture would fail the spec for doing its job.
      'playwright/tests/crash-telemetry.spec.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              message:
                "Import from '../fixtures/crash-watch' instead, so a renderer that dies " +
                'during this spec fails it. That module re-exports expect, Page and the ' +
                'rest unchanged.',
            },
          ],
        },
      ],
    },
  },
])
