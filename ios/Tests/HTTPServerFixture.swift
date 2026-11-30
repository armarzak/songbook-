import Foundation
import Network
@main struct HTTPServerFixture {
    static func main() {
        let server = LoopbackServer(root: URL(fileURLWithPath: CommandLine.arguments[1]))
        server.start { result in
            switch result { case .success: print("READY"); fflush(stdout)
            case .failure: print("PORT_UNAVAILABLE"); fflush(stdout); exit(2) }
        }
        dispatchMain()
    }
}
