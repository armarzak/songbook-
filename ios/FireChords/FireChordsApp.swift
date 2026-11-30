import SwiftUI
import WebKit

#if DEBUG
enum DebugProbeState { static var idleTransitions: [Bool] = [] }
#endif

@main
struct FireChordsApp: App {
    var body: some Scene { WindowGroup { FireChordsRootView() } }
}
struct FireChordsRootView: View {
    @StateObject private var model = AppModel.shared
    var body: some View {
        Group {
            if let error = model.error {
                VStack(spacing: 16) {
                    Text("FireChords").font(.title)
                    Text(error)
                    Text("Адрес приложения фиксирован: 127.0.0.1:47641. Закройте другую копию приложения и запустите снова.").font(.footnote)
                }.padding()
            } else if model.ready {
                SongbookView(transport: model.transport).ignoresSafeArea(edges: .bottom)
            } else {
                ProgressView("Открываем песенник офлайн…")
            }
        }.onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in
            UIApplication.shared.isIdleTimerDisabled = false
            model.transport.stopForBackground()
        }
    }
}

#Preview("Песенник") { FireChordsRootView() }

final class AppModel: ObservableObject {
    // The app root and Canvas share one listener per process.
    static let shared = AppModel()
    @Published var ready = false
    @Published var error: String?
    let transport = PartyTransport()
    private var server: LoopbackServer?
    private init() {
        transport.activeChanged = { active in
            UIApplication.shared.isIdleTimerDisabled = active
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("--self-test") { DebugProbeState.idleTransitions.append(UIApplication.shared.isIdleTimerDisabled) }
            #endif
        }
        guard let root = Bundle.main.url(forResource: "Web", withExtension: nil) else { error = "В bundle нет веб-ресурсов"; return }
        let s = LoopbackServer(root: root); server = s
        s.start { [weak self] result in DispatchQueue.main.async {
            switch result { case .success: self?.ready = true; case .failure(let e): self?.error = "Не удалось открыть локальный сервер: " + e.localizedDescription }
        } }
    }
}
struct SongbookView: UIViewRepresentable {
    let transport: PartyTransport
    func makeCoordinator() -> Coordinator { Coordinator(transport: transport) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration(); config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.userContentController.add(context.coordinator, name: "fcParty")
        config.userContentController.addUserScript(WKUserScript(source: Coordinator.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator; view.uiDelegate = context.coordinator
        view.isInspectable = true
        context.coordinator.webView = view
        transport.event = { [weak coordinator = context.coordinator] event, done in coordinator?.emit(event, done: done) ?? done() }
        view.load(URLRequest(url: URL(string: "http://127.0.0.1:47641/")!)); return view
    }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
        weak var webView: WKWebView?
        let transport: PartyTransport
        var pending = 0
        init(transport: PartyTransport) { self.transport = transport }
        static let script = """
        (()=>{let seq=0;const waiting=new Map();const bridge={request(op,payload={}){return new Promise((resolve,reject)=>{if(waiting.size>=32){reject(new Error('Native request queue full'));return}const id=++seq;const timer=setTimeout(()=>{waiting.delete(id);reject(new Error('Native request timed out'))},35000);waiting.set(id,{resolve,reject,timer});window.webkit.messageHandlers.fcParty.postMessage({id,op,payload})})},_receive(id,result,error){const p=waiting.get(id);if(!p)return;waiting.delete(id);clearTimeout(p.timer);error?p.reject(new Error(error)):p.resolve(result)}};Object.defineProperty(window,'FCNativeParty',{value:bridge,writable:false,configurable:false})})();
        """
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            let origin = message.frameInfo.securityOrigin
            guard message.frameInfo.isMainFrame, origin.protocol == "http", origin.host == "127.0.0.1", origin.port == 47641,
                  let body = message.body as? [String:Any], let id = body["id"] as? Int, let op = body["op"] as? String else { return }
            guard pending < 32 else { reply(id, result: .failure(PartyFailure.invalid("Очередь команд переполнена"))); return }
            let payload = body["payload"] as? [String:Any] ?? [:]
            guard let size = try? JSONSerialization.data(withJSONObject: payload).count, size <= 240_000 else { reply(id, result: .failure(PartyFailure.invalid("Команда слишком большая"))); return }
            pending += 1
            transport.request(op, payload: payload) { [weak self] result in DispatchQueue.main.async { self?.pending -= 1; self?.reply(id, result: result) } }
        }
        private func json(_ object: Any) -> String { String(data: (try? JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed, .sortedKeys])) ?? Data("null".utf8), encoding: .utf8)! }
        func reply(_ id: Int, result: Result<[String:Any],Error>) {
            guard LocalAssets.trusted(webView?.url) else { return }
            switch result {
            case .success(let value): webView?.evaluateJavaScript("window.FCNativeParty._receive(\(id),\(json(value)),null)", completionHandler: nil)
            case .failure(let error): webView?.evaluateJavaScript("window.FCNativeParty._receive(\(id),null,\(json(error.localizedDescription)))", completionHandler: nil)
            }
        }
        func emit(_ event: [String:Any], done: @escaping () -> Void) {
            guard let webView, LocalAssets.trusted(webView.url) else { done(); return }
            webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('fc-native-party',{detail:\(json(event))}))") { _,_ in done() }
        }
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
            guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
            if LocalAssets.trusted(url) || navigationAction.targetFrame?.isMainFrame == false { decisionHandler(.allow) }
            else { if ["http","https"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }; decisionHandler(.cancel) }
        }
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = navigationAction.request.url, ["http","https"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }; return nil
        }
        private func present(_ alert: UIAlertController) {
            guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene, var vc = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else { return }
            while let next = vc.presentedViewController { vc = next }; vc.present(alert, animated: true)
        }
        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ()->Void) {
            let alert = UIAlertController(title: "FireChords", message: message, preferredStyle: .alert); alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() }); present(alert)
        }
        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool)->Void) {
            let alert = UIAlertController(title: "FireChords", message: message, preferredStyle: .alert); alert.addAction(UIAlertAction(title: "Отмена", style: .cancel) { _ in completionHandler(false) }); alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) }); present(alert)
        }
        #if DEBUG
        private func probe(_ record: [String:Any], name: String) {
            guard ProcessInfo.processInfo.arguments.contains("--self-test"), let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first, let data = try? JSONSerialization.data(withJSONObject: record, options: [.prettyPrinted,.sortedKeys]) else { return }
            do { try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true); try data.write(to: dir.appendingPathComponent(name)) } catch { NSLog("Debug probe write failed: %@", error.localizedDescription) }
        }
        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { probe(["started":true,"url":webView.url?.absoluteString ?? "nil"], name:"navigation-probe.json") }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { probe(["error":error.localizedDescription,"url":webView.url?.absoluteString ?? "nil"], name:"navigation-probe.json") }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { probe(["error":error.localizedDescription], name:"navigation-probe.json") }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { probe(["error":"Web content process terminated"], name:"navigation-probe.json") }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            probe(["committed":true,"url":webView.url?.absoluteString ?? "nil"], name:"navigation-probe.json")
        }
        #endif
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            #if DEBUG
            guard ProcessInfo.processInfo.arguments.contains("--self-test") else { return }
            let js = """
            (async()=>{const open=()=>new Promise((ok,no)=>{const r=indexedDB.open('fc-native-smoke',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onerror=()=>no(r.error);r.onsuccess=()=>ok(r.result)});const db=await open();const previous=await new Promise((ok,no)=>{const t=db.transaction('kv');const r=t.objectStore('kv').get('persist');r.onsuccess=()=>ok(r.result||null);r.onerror=()=>no(r.error)});await new Promise((ok,no)=>{const t=db.transaction('kv','readwrite');t.objectStore('kv').put('survives-relaunch','persist');t.oncomplete=ok;t.onerror=()=>no(t.error)});const previousLocal=localStorage.getItem('fc-native-smoke');localStorage.setItem('fc-native-smoke','survives-relaunch');await window.FCNativeParty.request('host');await window.FCNativeParty.request('stop');window.FCParty?.open();return {partyPanel:document.querySelector('.party-panel')?.innerText.slice(0,300)||null,previousLocal,nativeUI:typeof window.FCParty?.open==='function',nativeTransport:window.FCParty?.diagnostics?.()?.transport||null,origin:location.origin,secure:isSecureContext,crypto:!!crypto.subtle,indexedDB:true,previous,bridge:true,title:document.title,body:document.body.innerText.slice(0,100),serviceWorker:!!navigator.serviceWorker}})()
            """
            webView.callAsyncJavaScript("return await " + js, arguments: [:], in: nil, in: .page) { result in
                var record: [String:Any]
                switch result { case .success(let value): record = value as? [String:Any] ?? ["error":"Not a dictionary"]
                case .failure(let error): record = ["error":error.localizedDescription] }
                record["idleTransitions"] = DebugProbeState.idleTransitions
                self.probe(record, name:"integration-probe.json")
            }
            #endif
        }
    }
}
