# Stem player (v195)

Open a song → ⋯ → “Стемы · многодорожечный плеер”. Select one ZIP archive from Logic's track export or several WAV files together. The files must share the same project start, including leading silence; different ending lengths are supported. `.logicx` projects are not imported.

The importer validates ZIP entry sizes, CRCs and WAV headers. It imports individual tracks, automatically labels Vocals / Drums / Bass / Guitar / Piano / Other, and excludes files labelled `(Stems)` as full-reference mixes. The user's When You're Young archive was inspected: its Stems file matches the sum of the other six WAVs (sampled correlation > 0.99999998). It must not play alongside them.

Sets and original WAV blobs live in a separate IndexedDB database `firechords-stems`, independent from existing backing tracks. Replacement commits the new manifest before removing the old audio. Original private audio is not included in the site or repository. Play/Pause and Mixer also appear in the song toolbar after import; closing the mixer does not stop playback. Mute, Solo and per-track volume are saved per set. Multiple Solo tracks are allowed; a muted Solo track remains muted.

All sources are scheduled at the same Web Audio clock instant and share a master output. Pause and seek stop/rebuild sources at one common offset. Shorter files naturally end first. Small sets decode to stereo at 22.05 kHz. Since v200, an estimated decoded size above 256 MiB automatically selects local chunk playback instead of rejecting the set; original WAV files remain unchanged. Current import limits: 12 components, 100 MiB per file, 450 MiB total or ZIP size. WAV-only audio import; ZIP64 and encrypted ZIPs are not supported. Physical iPhone memory/performance still requires a device test.

The timing picker selects existing backing or Hitmos timestamps. Lyric follow and Party use the mixer clock. Starting the native backing track or Hitmos pauses the stems, and navigation releases decoded buffers. Party guests cannot start a second stem player. Since v198, the mixer also offers direct line marking and resuming against its shared audio clock, with seek and track toggles visible during marking. These timestamps use the backing timing fields, independently from Hitmos.

For another device, sign in through existing Google Drive settings. In the stem dialog, upload the imported local set, then use “Скачать с Диска” on the other device under the same song. New app-owned private Drive copies are created using existing `drive.file` access; arbitrary pre-existing folders are not silently granted to the app. The manifest is uploaded last, repeated uploads of the same source revision are skipped, and downloading validates file ownership tags, sizes and WAV data. Existing local sets are not overwritten by download. Uploaded revisions and partial cloud uploads are not automatically deleted.

Validation:
- `node tests/stems-core.test.cjs`: ZIP/WAV handling, reference classification, shared source start, pause/seek and gain routing for mute/solo.
- `node tests/drive-stems.test.cjs`: mocked Drive grouped upload, duplicate prevention, metadata validation and download. Existing Drive tests also pass. Live Google authorization/upload of this set still requires the user's account session.
- `STEMS_TEST_ZIP=<local archive path> node tests/stems-browser.test.cjs`: real archive in isolated Chrome; six components, playback, mute/solo, seek, pause, Party clock, navigation cleanup, persisted set/mute after page reload. Tested with the user's 182,139,161-byte ZIP; no private test audio is committed.

ZIP library: fflate 0.8.2, MIT license under `vendor/`.

## Direct folder links (v196)

The stem dialog now accepts a Google Drive folder link, lists WAV files and their total size, and downloads each component directly into the existing local stem store. ZIP creation on iPhone is unnecessary. A `(Stems)` reference mix is excluded before download, and existing local sets are not overwritten.

Arbitrary pre-existing private folders are outside the app's original `drive.file` permission. This optional path therefore requests a separate `drive.readonly` token via an explicit Google consent flow. The UI discloses that this permission covers the whole Drive, not just the pasted folder. The feature performs only GET requests scoped by the supplied folder ID and its direct WAV children. It never changes source sharing or contents. The read token is memory-only, separate from the normal app-file write token, and is cleared by Disconnect. Google Cloud testing/consent settings may require adding the read-only scope; live authorization has not been tested with the user's account. The original app-owned set sync still uses the narrower permission.

`tests/drive-folder.test.cjs` mocks Google authorization and API responses to verify URL parsing, metadata-only preview, the separate read-only scope, WAV selection and byte-size checks. Browser UI import was tested with synthetic WAVs, including reference-mix exclusion. Real set playback remains covered by the prior archive test.

## Remembered folders and consent (v199)

Each song stores its own `stemsFolderUrl` and `stemsFolderAt`. Valid links save on field change, on “Сохранить ссылку”, and when checking a folder, even if Google authorization is cancelled. Emptying and saving the field removes the association. Links travel with the song through backups and the existing songbook sync, which already runs at launch and when connectivity returns. A separate field timestamp protects new folder changes and deletions from unrelated edits made on another device. An open mixer refreshes synced links without overwriting a draft being typed. Audio itself remains a deliberate download; source WAVs are not downloaded just by opening the app.

Google requests now use `prompt: ''` instead of forced consent or forced account selection. Valid tokens are reused in memory, including an already granted `drive.readonly` scope returned during normal Drive connection. Closing the app or token expiry can still require another user-initiated token request; tokens and credentials are never added to song data or persistent storage. Saving before checking starts concurrently with the OAuth request so iPhone popup activation stays within the button gesture.

`node tests/stems-folder-sync.test.cjs` checks per-song link persistence, clearing, validation, cancelled authorization, draft preservation and automatic startup sync against a mocked second device. OAuth tests check prompt options and session reuse; live Google consent still needs testing with the user's session.

## Long sets (v200)

`stems-stream.js` reads only RIFF chunk headers and selected PCM frames from the existing IndexedDB blobs. It builds standalone two-second WAV windows (including Float32 `fact` data and extensible format headers), decodes them in stereo at the same 22.05 kHz rate as the original mixer, and schedules all components against one Web Audio clock. About eight seconds are prepared ahead; ended nodes are disconnected and removed. No network requests or additional downloads are involved, and existing imported sets need no migration.

Seek cancels the old scheduled window, starts from the corresponding source frame in each file, and preserves a shared position. Generation checks discard late decodes after pause, seeking or navigation. During seek preparation, line marking waits for audio readiness. Mute, Solo, gain routing, Party clock and saved timing fields remain shared with the normal mixer. If background scheduling is delayed, expired chunks are skipped against the common clock rather than accumulating track drift. Uncompressed PCM and Float32 mono/stereo WAV, including WAVE_FORMAT_EXTENSIBLE, are supported for long sets; compressed WAV codecs are not frame-sliced.

`node tests/stems-stream.test.cjs` checks exact PCM continuity, frame-based seek, Float32/extensible headers, common scheduling, bounded buffers and cancellation. `node tests/stems-stream-browser.test.cjs` imports six synthetic stereo tracks of 400 seconds (6:40), verifies real browser decoding (including extensible Float32), plays across multiple chunk boundaries with no recorded underruns, seeks to 6:30, mutes tracks, pauses, marks lyrics and cancels on navigation. Scheduled decoded buffers stayed below 16 MiB. The existing real Logic ZIP marking test also passes; physical iPhone/background playback still needs device validation.
