# Mobile browser parity matrix

Tracks VirtualRow's behaviour on emulated mobile browsers against the desktop
baseline. Covers issue [#1045](https://github.com/maximum-trainer/virtualrow/issues/1045).

Emulation runs through Playwright device descriptors in
[`playwright/playwright.config.mobile.ts`](../playwright/playwright.config.mobile.ts),
driven by [`playwright/tests/mobile-parity.spec.ts`](../playwright/tests/mobile-parity.spec.ts).
Run locally with `npm run test:e2e:mobile`; CI runs it in the `mobile-e2e`
job of `.github/workflows/next-branch-ci.yml`.

Emulation is **not** a substitute for real-device testing. This matrix is
the emulated baseline; a separate real-device pass is tracked as a
follow-up.

## Device profiles

| Code                      | Platform          | Engine   | Form factor | Viewport (portrait) |
| ------------------------- | ----------------- | -------- | ----------- | ------------------- |
| `android-phone-*`         | Android (Pixel 7) | Chromium | Phone       | 412 × 915           |
| `android-tablet-*`        | Android (Galaxy Tab S4) | Chromium | Tablet | 712 × 1138          |
| `ios-phone-*`             | iOS (iPhone 14)   | WebKit   | Phone       | 390 × 664           |
| `ios-tablet-*`            | iOS (iPad Pro 11) | WebKit   | Tablet      | 834 × 1194          |

Each profile runs in portrait and landscape.

## Parity table

| Feature                                    | Android phone | Android tablet | iOS phone (Safari) | iOS tablet (Safari) |
| ------------------------------------------ | ------------- | -------------- | ------------------ | ------------------- |
| Landing: demo route pre-selected           | ✅ covered    | ✅ covered     | ✅ covered         | ✅ covered          |
| Landing: start-disabled copy               | ✅ covered    | ✅ covered     | ✅ covered         | ✅ covered          |
| Landing: sign-in + guest notice visible    | ✅ covered    | ✅ covered     | ✅ covered         | ✅ covered          |
| No horizontal overflow                     | ✅ covered    | ✅ covered     | ✅ covered         | ✅ covered          |
| WebGPU engine presents a canvas            | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device¹    | ⚠️ real-device¹     |
| Renderer-unavailable fallback (no loop)    | ✅ covered    | ✅ covered     | ✅ covered         | ✅ covered          |
| Tier auto-detect (basic…extra-high)        | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Scene GLBs (trees / buildings / mountains) | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Camera cycle (touch gesture for `V`)       | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Rower-appearance picker                    | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| PM5 Web-Bluetooth connect                  | ⚠️ real-device²| ⚠️ real-device² | 🚫 unsupported³ | 🚫 unsupported³ |
| Simulated session on `/smoke/*`            | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Session summary: FIT export download       | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| intervals.icu upload + C2 Logbook push     | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Ghost rowers (up to 3)                     | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Fleet / live rowers (opt-in)               | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Route config: search + import              | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Basemap tiles (route map)                  | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Safe-area / notch / gesture-bar clipping   | ✅ covered    | ✅ covered     | ✅ covered         | ✅ covered          |
| Frame pacing meets tier `RENDER_BUDGET`    | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |
| Sign-in PKCE round-trip                    | ⚠️ real-device| ⚠️ real-device | ⚠️ real-device     | ⚠️ real-device      |

**Legend**

- ✅ covered — asserted by `mobile-parity.spec.ts` on this emulated profile.
- ⚠️ real-device — behaviour depends on a hardware GPU, hardware BLE, or a
  real browser with network access to sign-in / tiles / sync endpoints that
  are proxy-denied from CI; covered by the real-device follow-up pass.
- 🚫 unsupported — a documented platform gap; the fallback UX is listed
  under _Known platform gaps_.

**Footnotes**

¹ Mobile Safari began shipping WebGPU behind a flag on recent iOS versions;
real-device coverage of the live canvas path should pin an OS version
range. On older iOS / iPadOS the fallback below is the expected path.

² Web Bluetooth is available in Chrome for Android under the usual
permission prompt. Hardware-free PM5 flows (mock, demo) are covered by the
desktop suite.

³ Web Bluetooth has never shipped in Mobile Safari. The guest-landing copy
names the missing device under the start control; a follow-up task owns
clearer in-session messaging when a user signs in on iOS.

## Known platform gaps

- **WebGPU on older iOS Safari** — the engine shows
  `renderer-unavailable` cleanly (same pattern as device-lost UX, #586).
  The guest can still read route details and sign in; starting a session
  is blocked. Caught by MP-5.
- **Web Bluetooth on iOS Safari** — not available in any iOS browser
  (every iOS browser uses the system WebKit). The start control stays
  disabled with the "Connect PM5 First" copy. Caught by MP-2.
- **Touch gestures for keyboard shortcuts** — the `V` key cycles cameras
  on desktop; on touch devices this is only reachable through an on-screen
  control. Real-device coverage required.

## Running the pass

```bash
# Local
npm run test:e2e:mobile

# Point at a server you already have running
BASE_URL=http://localhost:5173/virtualrow/app/ \
  npx playwright test --config=playwright/playwright.config.mobile.ts
```

CI runs the same config on `ubuntu-24.04` under the `mobile-e2e` job and
uploads a report artifact on failure.

## Follow-ups

Regressions and real-device gaps go in new issues linked to #1045. When a
row above moves from ⚠️ to ✅, update both the table and the spec at the
same time.
