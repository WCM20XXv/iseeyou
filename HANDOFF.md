# Jump Trace — prototype handoff

Local source repository: /Users/WC/Documents/ChatGPT/_posture recognition_/jump-trace
Live prototype: https://jump-trace-studio.foggyherring.chatgpt.site/
Source revision: 8e4adb9f00036b8cfb71e3f9620a123b1385028b
No GitHub remote is configured. This ZIP contains editable source, tests, build configuration, built files, and the 131-clip UCF101 BasketballDunk test library. It excludes local dependencies, hosting metadata, and agent state.

## Run
Requires Node.js/npm and Python 3. From the extracted jump-trace folder:

    npm ci
    npm run build
    npm test
    npm run dev

Open http://127.0.0.1:4173. MediaPipe and the pose model load over the internet. Live camera requires browser camera permission. Use HTTPS when hosting camera capture remotely. The Python batch preparation script is optional; its outputs are included.

## Continue development
This is a React/TypeScript browser prototype. Keep the existing live-video overlays, clip import, one/two-camera comparisons, reviewed jump events, saved sessions, tracking-quality warnings, and progress history. See README.md and src/ for current behavior. No native packaging or new repository setup has been requested yet.

Sessions and personal recordings are stored in IndexedDB in the original browser/site. They are not part of this ZIP and will not appear automatically on another domain or device. Save clip downloads an original video, not a rendered overlay.

The sample library is UCF101 research footage, not validated performance measurements. Only one athlete track has been visually verified; other tracks can be provisional or unavailable. Retain confidence gates and marker review. Rise and speed are estimates derived from flight time and assume similar center-of-mass heights at takeoff and landing. Two-camera mode synchronizes 2D views; it does not triangulate 3D motion.

## Added after the handoff
- `src/coaching.ts`: technique findings (fix first, looks good, what to mark for more feedback) shown under "Coaching focus" in the jump report, with a takeoff-type selector. Replaces the generic "Next attempt" paragraph.
- `src/livejump.ts`: streaming jump detection in the live camera preview, with an approximate airtime and rise readout and optional automatic stop after landing.
- `src/coach.ts`: `deepestKnee` knee-angle helper. Tests for all of the above in `tests/jump-analysis.test.ts`.

- `src/reach.ts`: height calibration, peak fingertip reach, distance to the rim and to a dunk, hip-travel cross-check. Settings live in `SessionMeta` (`heightCm`, `rimCm`, `standingReachCm`, all optional) and in `localStorage` under `jump-trace-athlete`.
- `src/plan.ts`: one-week training plan from the coaching findings, downloadable as text.
- The sample motion shows the full report (the `clip.url` gates in `src/coach.ts` were removed for this).
- `dist/manifest.webmanifest`, `dist/sw.js`, `dist/icon-*.png`: installable app with offline caching of the shell and the pose tracker. Bump the cache names in `sw.js` if cached tracker files ever need replacing.

- Rim marking (`clip.rim`) as the preferred ruler in `src/reach.ts`, with a hand-over-rim readout. `src/dunk.ts` suggests whether the dunk went in from ball colour above the rim and in the net; the user confirms (`clip.dunk`). All displayed units are feet, inches, and ft/s; storage stays metric.

- Sets: `findJumps` (events.ts) returns every non-overlapping jump; `src/sets.ts` swaps per-rep markers in and out of the clip (`clip.jumps`, `clip.activeJump`) and summarizes best, average, spread, and fatigue trend; `src/set.tsx` renders it. Clip limit raised to 45 s, live recording to 44 s.

Not yet validated on real footage. None of the 131 UCF101 clips shows a complete flight with visible shoes, so neither the clip detector nor the live detector finds a jump in the library, and coaching on the verified g21_c01 clip is withheld by the tracking gates. Both features were checked with synthetic poses and a browser run. Next steps: record clear side-view jumps (standing, one-foot, two-foot) to tune the guide ranges and detector margins; automatic rim detection and a real ball tracker are not built (the made-dunk check is a colour heuristic validated on one clip); native packaging, and cloud sync are not built.

- Posture and mobility: `src/body.ts` (shared angle and landmark helpers, steady pose over a few seconds), `src/posture.ts`, `src/mobility.ts`, `src/symmetry.ts`, `src/history.ts`, and the `src/posturepanel.tsx` screen (workspace button "Posture and mobility", or `?body` in the URL). History is in `localStorage` under `jump-trace-body-history`. The jump report gets a "Left and right balance" section, using the front clip of the same jump in two-camera mode. Clip slots get a pose data CSV download. The shell cache in `sw.js` is now `v2`. Live recordings no longer cap a recording's fallback duration at 20 s (it now matches the 45 s clip limit). Checked with synthetic poses only; not yet run on a real camera or real footage.
