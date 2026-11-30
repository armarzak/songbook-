# Validation — 2026-11-30

Environment: arm64 macOS 27.2.1; Xcode 27.2 (27B52); iPhoneOS SDK 27.2; installed iOS 27.2 simulator runtime. No additional runtime/components installed.

- Unsigned Debug generic iOS build: passed (`CODE_SIGNING_ALLOWED=NO`).
- Unsigned Debug generic iOS Simulator build: passed.
- Native checks: passed traversal/double-encoding/symlink restrictions, trusted origin restrictions, frame length bounds, JSON/UTF-8 bounds, invitation key validation.
- Actual macOS Network.framework TLS PSK connection with matching keys: both endpoints reached ready; client received the framed JSON payload.
- Actual wrong-key connection: server failed TLS with bad MAC; client reported TLS bad MAC waiting and was cancelled before ready. Test rejects timeout or any ready state. Production pending handshakes have a 15-second deadline; temporary route waiting is allowed only within that deadline.
- Production HTTP server tested on macOS: GET/HEAD 200, byte range 206 with correct body, traversal and double encoding 404, invalid range 416, foreign Host 400, second fixed-port listener refused. No origin fallback.
- Real simulator WKWebView: loaded bundled Fire Chords at `http://127.0.0.1:47641`; secure-context cryptography available; native bridge request completed; Party selected `apple-peer-to-peer`; IndexedDB worked.
- Full simulator app termination/relaunch: both IndexedDB `previous` and localStorage `previousLocal` returned `survives-relaunch` (first launch returned null).
- Final updated simulator product: actual native Party panel opened; native host/stop Promise calls completed; `UIApplication.shared.isIdleTimerDisabled` transitions were exactly `[false, true, false]`. localStorage and IndexedDB markers also survived this app update.
- Service workers were unavailable in this WKWebView. Offline assets are served directly from the app bundle, without relying on a service worker.

First-run simulator startup was slow and initially displayed a white page; it was not treated as a successful test. A restart plus navigation diagnostics were used, then the actual page/bridge/storage results above were obtained. Navigation error/process termination probes are available in Debug builds launched with `--self-test`.

The native bridge web implementation from `codex/ios-party-web` through `91637d7` is merged, including stopped-event cleanup and bounded per-peer send queue. Root web files were not edited by the native work.

One physical iPhone was detected connected by cable and paired. Developer Mode was disabled at the readiness check; no device installation or signing/account change was performed. The project is opened in Xcode. Select a development Team manually and enable Developer Mode on the phone before a physical run.

Limits: TLS checks above run on macOS, not between two physical iPhones. Offline Apple peer-to-peer topology, song/clock sync on real phones, camera/microphone permissions, imported private media, OAuth and background/lock behaviour on hardware still need hands-on validation. App/PWA storage are separate. No claim of production readiness or real-device connectivity is made.

## Physical iPhone 12 — 2026-12-01

- Developer Mode enabled; device paired and connected by cable.
- Development signature verified on a temporary app binary and the complete device app using an isolated keychain.
- Signed physical-device Debug build passed. Its provisioning profile was current, included the phone and the selected certificate, and matched the app bundle/team entitlements.
- Installation on the physical iPhone 12 succeeded. Initial launch was rejected by iOS; after the user manually trusted the developer profile, the device launch command succeeded.
- The user confirmed the actual songbook screen with album covers and songs was visible on iPhone 12. No claim is made about peer-to-peer radio connectivity between two physical phones; that remains untested.
- Local signing configuration uses the explicitly selected new Personal Team, prototype bundle identifier and the isolated `FireChordsParty` keychain. These personal settings are intentionally not committed. Existing original identities were not revoked or deleted; the default keychain remained `login`.
- The isolated key copy required configuring its partition access for Apple's signing tools. The user authorized this and supplied the new keychain password locally; no password or private key was stored in the repository.
- The installed free Personal Team profile expires at 2026-12-08 00:30 Europe/Moscow. Rebuild/reinstall is required after expiry.
