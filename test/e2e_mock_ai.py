import http.server, json, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        user = body["messages"][1]["content"]
        open("/tmp/ai_prompt.txt","w").write(body["messages"][0]["content"] + "\n---\n" + user)
        reply = {"fixes":[{"command":"echo AI-FIXED","explanation":"mock model fix"}]}
        out = json.dumps({"choices":[{"message":{"content":json.dumps(reply)}}]}).encode()
        self.send_response(200); self.send_header("content-type","application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self,*a): pass
http.server.HTTPServer(("127.0.0.1", 8765), H).serve_forever()
