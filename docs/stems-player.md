# Stem player (v195)

Open a song → ⋯ → “Стемы · многодорожечный плеер”. Select one ZIP archive from Logic's track export or several WAV files together. The files must share the same project start, including leading silence; different ending lengths are supported. `.logicx` projects are not imported.

The importer validates ZIP entry sizes, CRCs and WAV headers. It imports individual tracks, automatically labels Vocals / Drums / Bass / Guitar / Piano / Other, and excludes files labelled `(Stems)` as full-reference mixes. The user's When You're Young archive was inspected: its Stems file matches the sum of the other six WAVs (sampled correlation > 0.99999998). It must not play alongside them.

Sets and original WAV blobs live in a separate IndexedDB database `firechords-stems`, independent from existing backing tracks. Replacement commits the new manifest before removing the old audio. Original private audio is not included in the site or repository. Play/Pause and Mixer also appear in the song toolbar after import; closing the mixer does not stop playback. Mute, Solo and per-track volume are saved per set. Multiple Solo tracks are allowed; a muted Solo track remains muted.

All sources are scheduled at the same Web Audio clock instant and share a master output. Pause and seek stop/rebuild sources at one common offset. Shorter files naturally end first. Memory is bounded by decoding stereo at 22.05 kHz, with an estimated 256 MiB decoded limit; original WAV files remain unchanged. Current limits: 12 components, 100 MiB per file, 450 MiB total or ZIP size. WAV-only audio import; ZIP64 and encrypted ZIPs are not supported. Physical iPhone memory/performance still requires a device test.

The timing picker selects existing backing or Hitmos timestamps. Lyric follow and Party use the mixer clock. Starting the native backing track or Hitmos pauses the stems, and navigation releases decoded buffers. Party guests cannot start a second stem player. Adding direct manual marking against the stem clock is outside this first version; use existing timing or the full reference backing file for marking.

For another device, sign in through existing Google Drive settings. In the stem dialog, upload the imported local set, then use “Скачать с Диска” on the other device under the same song. New app-owned private Drive copies are created using existing `drive.file` access; arbitrary pre-existing folders are not silently granted to the app. The manifest is uploaded last, repeated uploads of the same source revision are skipped, and downloading validates file ownership tags, sizes and WAV data. Existing local sets are not overwritten by download. Uploaded revisions and partial cloud uploads are not automatically deleted.

Validation:
- `node tests/stems-core.test.cjs`: ZIP/WAV handling, reference classification, shared source start, pause/seek and gain routing for mute/solo.
- `node tests/drive-stems.test.cjs`: mocked Drive grouped upload, duplicate prevention, metadata validation and download. Existing Drive tests also pass. Live Google authorization/upload of this set still requires the user's account session.
- `STEMS_TEST_ZIP=<local archive path> node tests/stems-browser.test.cjs`: real archive in isolated Chrome; six components, playback, mute/solo, seek, pause, Party clock, navigation cleanup, persisted set/mute after page reload. Tested with the user's 182,139,161-byte ZIP; no private test audio is committed.

ZIP library: fflate 0.8.2, MIT license under `vendor/`.
