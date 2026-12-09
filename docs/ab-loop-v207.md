# A–B rehearsal loop — v207

Added A, B, repeat toggle and reset controls to the local backing transport, the direct Hitmos audio player and the stem mini mixer. The external Hitmos iframe cannot expose its playback clock and does not receive loop controls. Instrument-independent stem looping uses the mixer's shared seek, retaining mute/solo/volume settings.

A records the current time. B must be at least 0.5 seconds after A and enables repeat. Pause does not seek or restart playback. At B, active playback seeks back to A; reaching the media end also resumes the loop. Reset clears both bounds. Boundaries are kept in local storage separately by song and audio source; restoring never enables repeat automatically. Marking and Party guest mode disable the loop. Switching songs or replacing a loaded audio source disables repeat.

The polling interval is 50 ms; this is a rehearsal loop, with a possible short gap while streamed stems seek, rather than a sample-accurate seamless audio loop.

Validation: controller tests cover bounds, minimum duration, pause, repeat off, media end, saved bounds, overlapping seeks and reset. Existing stem core, streamed-stem and metronome tests passed. No physical iPhone validation performed.
