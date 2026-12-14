# Jump Trace

Compare two jump attempts with takeoff-aligned tracers, wireframes, and video replay. Switch to two cameras for a synchronized side and front view.

Run locally with `npm install`, `npm run build`, then `npm run dev`. Open http://127.0.0.1:4173. The built files are in `dist/`.

Start with the labeled synthetic sample or import clips (up to 45 seconds; several jumps in one clip become a set). Use a fixed camera position, consistent framing, and the same approach lane for both attempts. In two-camera mode, import the front and side recordings of each attempt and mark the same takeoff event in each clip. Clip analysis runs locally. An internet connection is needed to load MediaPipe and its pose model. Unsaved recordings can be lost when the tab closes. Use Sessions to save videos and markers in this browser.

The rise estimate is based on side-view airtime and assumes the athlete's center of mass is at roughly the same height at takeoff and landing. The two-camera view displays synchronized 2D overlays.

Open Live camera to preview a wireframe and a moving tracer directly over the camera feed. Allow camera access, choose Jump 1 or Jump 2, then start and stop the recording. The app opens the captured clip for takeoff and landing marking. Live capture uses one camera at a time. Import a simultaneous recording from a second camera for two-angle comparison.

Choose **Save clip** in the marking dialog or next to a clip in Compare clips to save the original video. The replay overlays are drawn separately. Use Sessions to keep the comparison, or download its original recordings before closing the tab.

The Dunk library contains all 131 UCF101 BasketballDunk clips as MP4, their precomputed pose results, and a downloadable alignment report. The library survives reopening the app. Source videos and camera positions vary, so use this set to evaluate the tracker. It is not a set of measured athlete performances.

The g21_c01 athlete track and takeoff were visually checked. The g02_c01 video takeoff was visually checked, but its pose track remains provisional. Provisional overlays require an explicit toggle and their body-based coaching is withheld. Other takeoff alignments are estimated or unavailable. Final contacts and landings obscured by footage stay unmarked. Event edits to library clips are stored in this browser.

Use ?jump1=v_BasketballDunk_g21_c01&jump2=v_BasketballDunk_g02_c01 for the prepared comparison or ?library=1 for the complete library. The file dist/dataset/alignment-report.csv records every result. The script scripts/prepare-dataset.py documents the local batch analysis; manual review decisions live in scripts/dataset-review.json, which is kept locally and not committed.


New recordings receive provisional takeoff and landing suggestions when a complete flight and visible feet can be identified. Final-plant and second-to-last-contact suggestions are included only when distinct foot contacts are visible. Record one jump per clip using a fixed side view. The review dialog lets you jump to, correct, clear, or confirm each marker. Finding missing markers preserves events already checked.

The jump report shows measurements with a suggested label until their required markers are checked. Replay links open the relevant frame. Comparing attempts requires confirmation of the same athlete, camera setup, and real playback speed; coaching differences use only checked measurements. Library clips with unverified athlete identity cannot produce body-based coaching.

Run npm test for regression checks of event suggestions at 25, 30, and 60 fps, missing-feet rejection, standing and running contacts, marker corrections, and comparison gates. The detector is a conservative image-space heuristic and its timings still need validation against clearly filmed real jumps.


Saved sessions use IndexedDB for video blobs, pose frames, athlete/date/notes, takeoff style, and marker state. Save session creates a snapshot; use Save changes after editing. Session links restore their saved comparison in the same browser. Browser data clearing or storage eviction can remove this local data; downloaded clips provide an independent video copy. Sessions are not uploaded or synchronized between devices.

Progress history includes checked measurements only when real-speed footage is confirmed and test footage is excluded. Tracking visibility is reported for hips and shoes, with replay links and timeline annotations for gaps or abrupt landmark movement. Body-derived measurements are withheld when the analysis window contains a hip gap or abrupt movement. Visibility does not by itself verify the athlete's identity.


## Coaching focus

The jump report turns checked measurements into a short list of things to work on, ordered by how far each is from its guide range, followed by what already looks good. Each item gives the measured evidence, one cue to try, a drill, and a replay link. Rules cover arm-swing timing, time spent at the bottom of the dip, deepest knee bend, final plant to takeoff, the final two steps (two-foot takeoffs), and landing stiffness. Choose the takeoff type in the report (or in Sessions) because the knee-bend and ground-contact ranges differ for standing, one-foot, and two-foot jumps.

Coaching obeys the same gates as the measurements. Nothing is produced from a suggested takeoff. Body-based items are withheld for unverified tracks and when hips are unclear near takeoff. Contact items require checked plant and second-to-last-contact markers. The report lists what to mark or re-record to get more feedback. The guide ranges in `src/coaching.ts` (`guide`) are general coaching rules of thumb, not validated thresholds. Tune them against real side-view recordings.

## Live jump detection

The live camera preview now detects jumps as they happen. It reports approximate airtime and rise for the latest jump and keeps a count and best for the camera session. With “Stop recording after landing” on, a recording ends about a second after a detected landing and opens for marker review. Detection (`src/livejump.ts`) needs both shoes, hips, and shoulders in view, a settled floor level before takeoff, and a visible takeoff and landing. Alternating approach steps, one lifted leg, and jumps with a hidden takeoff are ignored. Live poses arrive at roughly 20 per second, so the preview numbers are estimates. The recorded clip with checked markers remains the measurement.

`npm test` also covers the coaching rules and gates, and live detection at 15 to 60 poses per second.

## Reach and rim

Enter the athlete's height in the jump report to scale a side-view clip to real distances (`src/reach.ts`). The app shows feet and inches throughout; values are stored in metric internally. The report then shows peak fingertip reach, how far that is above or below the rim (10 ft by default, adjustable), roughly how much more is needed for a one-hand dunk, jump height above standing reach, and hip travel after takeoff as a cross-check on the flight-time rise. A warning appears when hip travel and flight time disagree, which usually means slow-motion footage, a wrong marker, or a tilted camera. Height, standing reach, and rim height are remembered on the device and saved with sessions; best peak reach appears in athlete progress.

Choose “Mark the rim in the video” and click the front edge of the rim to use it as the ruler instead (stored as `clip.rim`). A marked rim sets the scale from its known height, is cross-checked against the entered height, and lets the report say whether a hand got over the rim. That is not a made dunk: the ball is not tracked yet.

Without a rim mark, the scale uses average body proportions and the tallest tracked pose before takeoff. Expect an inch or two of error. The rim distance is arithmetic from the entered rim height. The app does not detect the rim, the ball, or whether a dunk was made.

## Training week

Each report offers a one-week plan (`src/plan.ts`) built from the top coaching findings, with a general strength day and a jump-practice day, ordered by how far the reach is from a dunk. It can be saved as a text file. It is a general template, not individual advice.

## Sample report

The built-in sample motion now shows the full report, reach, coaching, and training week, so the app can be explored without a recording.

## Install and offline use

`dist/manifest.webmanifest` and `dist/sw.js` make the app installable from the browser menu (Add to Home Screen on a phone). After one online visit the app shell, the pose tracker, and its model are cached, so recording and analysis work offline. The dunk library still needs a connection. Service workers require HTTPS or localhost.

## Did the dunk go in?

With a rim marked on a clip that has video, the report offers “Check the video” (`src/dunk.ts`). It measures the share of ball-coloured pixels in a box just above the rim and in the net, frame by frame around the jump, and suggests Made when the ball shows above the rim and then in the net within half a second, or Missed when it shows above the rim only. The result stays a suggestion until you press Made or Missed, and you can always set it yourself. Confirmed results are saved with sessions and counted in athlete progress.

MediaPipe's general object detector was tried first and found no ball in the UCF101 dunk clips, even on an enlarged crop around the rim, which is why this uses colour at the rim instead. It has been checked on one real clip (g21_c01, a made dunk, with a slowly panning camera). It needs a fixed camera and an orange or brown ball, and a hand in the net can fool it.

## Sets of jumps in one clip

Clips can now be up to 45 seconds, and a clip holding several jumps is split into a set (`findJumps` in `src/events.ts`, `src/sets.ts`, `src/set.tsx`). The report lists every rep with its takeoff, airtime, and estimated rise, marks the best, and shows the average, the spread, and whether height dropped from the first half of the set to the second (a fatigue cue, needing four or more measured reps). Choose Analyze on any rep to load it into the full report, replay, reach, coaching, and dunk check. Each rep keeps its own checked markers and dunk result when you switch between them, and sets are saved with sessions. In live capture, turn off “Stop recording after landing” to record a set. “Try a sample set of five jumps” on the sample screen loads a synthetic set that tires toward the end.

## Posture and mobility

The Posture and mobility workspace screens standing posture, flexibility, and left and right balance with the camera or an imported video. Each check reads a few seconds of pose tracking, measures angles in the image, and lists what to work on with a cue and a general exercise.

- **Standing posture** (`src/posture.ts`): facing the camera, shoulder, hip, and head tilt, trunk shift, and head off center; from the side, forward head, trunk lean, and hips pushed forward. It needs the person to stand still and refuses the reading if they moved or body points were hidden.
- **Range of motion** (`src/mobility.ts`): overhead arm raise (shoulder flexion, left against right), bodyweight squat (depth, heel lift, knee caving, weight shift), single-leg squat (knee control, pelvic drop, left against right), and forward bend (hip bend and reach, withheld when the knees bend).
- **Landing balance** (`src/symmetry.ts`): a "Left and right balance" section in the jump report compares the knees after landing, which foot touches down first, and, with a front-view clip of the same jump, knee caving on each leg. It uses only checked landing markers and clear tracking.
- **History and export** (`src/history.ts`): results can be saved per athlete in this browser, the screen shows the change from the first saved check, and history downloads as CSV. Any tracked clip, or the frames of a posture check, downloads as a pose data CSV (time, then x, y, and visibility for all 33 landmarks) for analysis in a spreadsheet, Python, or R.

The guide values (`postureGuide`, `mobilityGuide`, `landingGuide`) are rules of thumb for one 2D camera, not validated norms, and the results are screening estimates, not a diagnosis. Tune the values against the team's own recordings, ideally compared with a goniometer or a lab system. Logic tests are in `tests/body-checks.test.ts` and run with `npm test`.

## Sample library is not in this repository
The UCF101 BasketballDunk clips and everything derived from them (`dist/dataset/`: videos, thumbnails, pose tracks, index, alignment report) are used only for local training and tuning, so they are excluded by `.gitignore`. To use the library locally, place the clips next to the project and run `scripts/prepare-dataset.py` to rebuild `dist/dataset/`. Without it, live camera and your own clips still work.
