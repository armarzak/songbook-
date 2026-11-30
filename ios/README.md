# FireChords Party — iOS prototype

Open `FireChords.xcodeproj`, shared scheme **FireChords**. Deployment target iOS 17; no package manager or project generator. Build uses the Python 3 shipped with Xcode command line tools. No Team is selected in this prototype.

## Xcode Canvas

Open `FireChords/FireChordsApp.swift`, select an installed iPhone simulator destination and show **Editor → Canvas**, then Resume/Refresh. The `Песенник` preview displays the actual bundled web app. App and Canvas roots share one `AppModel` per process. Stop a separately running simulator copy first because port 47641 is fixed; run only one live preview. Canvas does not require physical-device signing.

## Offline app and storage

`copy-web.py` copies only `web-resources.txt` plus explicitly allowed asset folders into the app bundle. It rejects symlinks, hidden paths and unexpected extensions. User files, repository metadata and private stems are excluded. The app serves that bundle on **http://127.0.0.1:47641** using a loopback-only Network listener. Port conflicts show an error; the origin never silently changes. HTTP headers, clients and asset reads are bounded; GET/HEAD and single start/end byte ranges support media playback.

WKWebView uses its persistent default data store. localStorage and IndexedDB survive relaunch at the fixed origin. The installed Safari/PWA and this app have separate storage: export/import a backup to transfer songs; private audio must be imported separately. Embedded Google OAuth is not guaranteed to work; a system authentication flow is future work. External main-frame web links open outside the app. Existing media embeds can load as subframes but have no native bridge access.

## Native Party contract

The document-start, main-frame bridge exposes `window.FCNativeParty.request(op, payload = {})` as a Promise. Only main-frame messages from the exact loopback origin are accepted.

- `host` → `{invite:{app:"FireChordsNativeParty",version:1,id:"UUID",key:"64 lowercase hex characters"}}`
- `join`, payload `{invite}` → `{}`; discovers exactly that UUID service.
- `send`, payload `{peerId,data}` → `{}`; data is a JSON string, at most 40,000 UTF-16 code units / 160,000 UTF-8 bytes.
- `stop` → `{}`; cancels discovery, deadlines and all connections.

Events use `CustomEvent("fc-native-party", {detail: ...})`: `peer-open`, `peer-close`, `message`, `status`, `error`, `stopped`. Backgrounding independently stops Party and emits `stopped` with a request for a new invitation. Ordinary `stop` does not emit `stopped`. While hosting/joining, the app disables automatic screen lock; stopping, startup failure, backgrounding and final guest disconnect restore it.

Bonjour `_fcparty._tcp` advertises only the random UUID. The QR contains a cryptographically random 32-byte secret. Network.framework TLS 1.2 PSK uses that exact secret and the fixed identity `FireChordsNativeParty-v1` with PSK-AES128-GCM-SHA256. No certificate bypass or unauthenticated transport. `includePeerToPeer` is enabled on listener/browser/connections. A 4-byte big-endian size prefixes each JSON message. Eight peers maximum; pending handshakes expire after 15 seconds, discovery after 30 seconds; outbound per-peer queue <=640,016 bytes and inbound delivery waits for JavaScript acknowledgement. Generations reject callbacks after cancellation; no reconnect loop is retained.

Apple peer-to-peer availability is enabled, but simulator/macOS tests **do not prove** an offline connection between two physical iPhones without an access point. Both phones must keep this prototype foregrounded; background audio/network continuation is not implemented. Manual lock still backgrounds/stops the session.

## Reproducible checks

From the repository root:

```sh
xcodebuild -project ios/FireChords.xcodeproj -scheme FireChords -configuration Debug -destination 'generic/platform=iOS' -derivedDataPath ios/DerivedData CODE_SIGNING_ALLOWED=NO build
xcodebuild -project ios/FireChords.xcodeproj -scheme FireChords -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath ios/DerivedData CODE_SIGNING_ALLOWED=NO build
swiftc ios/FireChords/Validation.swift ios/FireChords/PartyTransport.swift ios/Tests/NativeChecks.swift -o /tmp/fc-native-checks
/tmp/fc-native-checks
python3 ios/Tests/check-http.py  # stop the simulator app first: fixed port must be free
```

Native checks exercise path traversal / symlink rejection, origin checks, UTF-8/framing/message bounds, invite validation, and real Network.framework TLS connections with matching and wrong PSKs. Wrong PSK must never reach ready; the explicit TLS bad-MAC failure/waiting is rejected and cancelled, with a bounded 20-second test deadline (production pending connection deadline: 15 seconds).

HTTP checks exercise GET/HEAD, byte ranges, traversal rejection, Host validation and a second listener failing on the occupied fixed port.

For simulator storage smoke testing, install the simulator product, launch with `--self-test`, and read `Documents/integration-probe.json` in that simulator app's data container. Terminate and relaunch with the same argument: `previous` and `previousLocal` should equal `survives-relaunch`; `nativeUI` should be true and transport `apple-peer-to-peer`. The probe also starts/stops a short native host to record actual idle-timer transitions, then opens the native Party panel. This probe is Debug-only and creates its own test IndexedDB/localStorage keys, without reading user songs. See `Tests/RESULTS.md` for actual validation results.

No signing/account setup or physical-device installation is performed by these unsigned checks. The next physical test needs a developer to select their Team in Xcode and approve running on two iPhones; test same/different QR, local-network permission, no-router connectivity, screen lock/background, and song/clock synchronization.
