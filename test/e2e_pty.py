# End-to-end check: python3 test/e2e_pty.py zsh|fish (start test/e2e_mock_ai.py first; jbg must be on PATH at /tmp/jbgbin)
import os, pty, sys, time, select, re, tempfile, subprocess
shell = sys.argv[1]
home = tempfile.mkdtemp(); work = tempfile.mkdtemp()
os.makedirs(os.path.join(work, "src"))
subprocess.run(["git","init","-q","-b","main",work]); open(work+"/a","w").write("x")
subprocess.run("git add . && git -c user.name=t -c user.email=t@t commit -qm i && git branch develop", shell=True, cwd=work)
env = dict(os.environ, HOME=home, TERM="xterm", XDG_CACHE_HOME=home+"/c", XDG_DATA_HOME=home+"/d", XDG_CONFIG_HOME=home+"/cfg",
           JBG_AI_PROVIDER="openai", JBG_AI_URL="http://127.0.0.1:8765/v1/chat/completions", JBG_AI_KEY="sk-test", PATH="/tmp/jbgbin:"+os.environ["PATH"])
if shell == "zsh":
    open(home+"/.zshrc","w").write('PS1="$ "\neval "$(jbg init zsh --name bre)"\ncd %s\n' % work); argv=["zsh","-i"]
else:
    os.makedirs(home+"/.config/fish", exist_ok=True)
    open(home+"/.config/fish/config.fish","w").write('function fish_prompt; echo -n "\\$ "; end\nfunction fish_greeting; end\njbg init fish --name bre | source\ncd %s\n' % work); argv=["fish","-i"]
env["XDG_CONFIG_HOME"] = home+"/.config" if shell=="fish" else env["XDG_CONFIG_HOME"]
pid, fd = pty.fork()
if pid == 0: os.execvpe(argv[0], argv, env)
buf=b""
def read(t):
    global buf; end=time.time()+t
    while time.time()<end:
        r,_,_=select.select([fd],[],[],0.1)
        if r:
            try: buf+=os.read(fd,4096)
            except OSError: return
def send(s,t=1.5): os.write(fd,s.encode()); read(t)
read(2.5)
send("git checkout devlop\r", 2)
send("bre\r", 2.5); send("\r", 2)            # branch typo fixed
send("git branch --show-current\r")
send("cd src && gti log -1 --format=%s\r", 2)
send("bre\r", 2.5); send("\r", 2)            # chain fix
send("pwd\r")
send("frobnicate --now\r", 2)
send("bre\r", 3.5); send("\x1b", 1.5)        # AI path, cancel with esc
send("bre --ai\r", 3.5); send("\r", 2)        # AI path, accept
send("rm -rf /tmp/nothing-here-xyz/q 2>/dev/null; false\r")
send("exit\r", 1)
print(re.sub(rb"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r", b"", buf).decode(errors="replace"))
