# Visual-baseline re-record after #495 Phase 2

> **Historical.** #495 pre-dates the #542 WebGPU cutover; three.js and
> the CSM implementation referenced below are gone. Kept as a worked
> example of the `visual-baseline` label flow, which the WebGPU-era
> baseline job (`next-branch-ci.yml`) still follows today.

Phase 2 of #495 flipped `__VIRTUALROW_CSM` default-on, so the sun's shadow
ran through three's `CSM` with 2 / 3 / 4 cascades at medium / high /
extra-high. The committed PNGs under `playwright/tests/visual/__snapshots__/`
were recorded with the single-shadow-map path, so they no longer match.

This PR exists to re-record them: it carries the `visual-baseline` label,
so the `visual` job records every shot and uploads the artifact. Download
the `visual-baselines-*` artifact from this run, unzip it at the
repository root, commit the changed files, and push to this branch.

The published hero screenshots under `docs/` (`screenshot-rower-3d-*.png`,
`screenshot-activity.png`, `screenshot-route-selection.png`) are in the
same artifact, so #362's deployed images stay in step with the scene.
