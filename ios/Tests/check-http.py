#!/usr/bin/env python3
"""macOS integration test of the production loopback server; fixed port must be free."""
import http.client
import pathlib
import selectors
import subprocess
import tempfile

repo = pathlib.Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='fc-http-check-') as tmp:
    root = pathlib.Path(tmp)
    (root/'index.html').write_bytes(b'0123456789abcdef')
    binary = root/'fixture'
    subprocess.run(['swiftc', str(repo/'ios/FireChords/Validation.swift'), str(repo/'ios/FireChords/LoopbackServer.swift'), str(repo/'ios/Tests/HTTPServerFixture.swift'), '-o', str(binary)], check=True)
    server = subprocess.Popen([str(binary), str(root)], stdout=subprocess.PIPE, text=True)
    try:
        ready = selectors.DefaultSelector(); ready.register(server.stdout, selectors.EVENT_READ)
        assert ready.select(10), 'Server startup deadline exceeded'
        assert server.stdout.readline().strip() == 'READY', 'Port 47641 already occupied; stop the test app first'
        for method,path,headers,status,body in [
            ('GET','/',{},200,b'0123456789abcdef'),
            ('HEAD','/',{},200,b''),
            ('GET','/index.html',{'Range':'bytes=2-5'},206,b'2345'),
            ('GET','/%2e%2e/secret',{},404,b''),
            ('GET','/%252e%252e/secret',{},404,b''),
            ('GET','/',{'Range':'bytes=99-'},416,b''),
            ('GET','/',{'Host':'evil.example'},400,b'')]:
            c=http.client.HTTPConnection('127.0.0.1',47641,timeout=4)
            c.request(method,path,headers=headers); r=c.getresponse()
            assert (r.status,r.read()) == (status,body), (method,path,r.status)
            c.close(); print('PASS HTTP',method,path,status)
        conflict=subprocess.run([str(binary),str(root)],capture_output=True,text=True,timeout=5)
        assert conflict.returncode==2 and 'PORT_UNAVAILABLE' in conflict.stdout, 'A second server must fail instead of changing origin'
        print('PASS fixed-port conflict rejected')
    finally:
        server.terminate(); server.wait(timeout=5)
