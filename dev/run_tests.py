"""Runs every Backstitch test in a headless Microsoft Edge (or Chrome). Python 3 standard library only.

    python dev/run_tests.py            # from the project folder
    python dev/run_tests.py --serve    # or: open the printed address in any browser instead
    BROWSER=path/to/chrome.exe python dev/run_tests.py

It also writes thousands of random expressions and works out the right answers with Python itself, so
Backstitch's precedence and arithmetic are checked against a completely separate implementation.
"""
import functools, http.server, json, os, random, shutil, socket, subprocess, sys, tempfile, threading, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BROWSERS = [os.environ.get("BROWSER", ""),
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            shutil.which("google-chrome") or "", shutil.which("chromium") or ""]


def number(r, depth):
    """A random number expression as (Backstitch text, Python text). Brackets are often left out on purpose."""
    if depth == 0 or r.random() < 0.15:
        n = r.choice([str(r.randint(0, 12)), f"{r.randint(0, 9)}.{r.choice([5, 25, 75, 1])}"])
        return n, f"{float(n)!r}"
    kind = r.random()
    if kind < 0.12:
        a = number(r, depth - 1)
        return "-" + a[0], "-" + a[1]
    if kind < 0.35:
        a = number(r, depth - 1)
        return f"({a[0]})", f"({a[1]})"
    if kind < 0.45:
        a, n = number(r, depth - 1), r.choice(["2", "3", "-1", "2^2"])
        return f"{a[0]}^{n}", f"{a[1]}**{n.replace('^', '**')}"
    op = r.choice(["+", "-", "*", "/", "%", "+", "-", "*"])
    a, b = number(r, depth - 1), number(r, depth - 1)
    return f"{a[0]} {op} {b[0]}", f"{a[1]} {op} {b[1]}"


def truth(r, depth):
    kind = r.random()
    if depth == 0 or kind < 0.4:
        op = r.choice(["<", "<=", ">", ">=", "==", "!="])
        a, b = number(r, 1), number(r, 1)
        return f"{a[0]} {op} {b[0]}", f"{a[1]} {op} {b[1]}"
    a = truth(r, depth - 1)
    if kind < 0.55:
        return f"not {a[0]}", f"not {a[1]}"
    if kind < 0.65:
        return f"({a[0]})", f"({a[1]})"
    b, op = truth(r, depth - 1), r.choice(["and", "or"])
    return f"{a[0]} {op} {b[0]}", f"{a[1]} {op} {b[1]}"


def random_expressions(count=4000, seed=2026):
    r, out = random.Random(seed), []
    while len(out) < count:
        ours, python = truth(r, 3) if len(out) % 4 == 0 else number(r, 5)
        try:
            answer = eval(python)      # Python is the referee here; Backstitch itself never uses eval
            if isinstance(answer, complex) or abs(answer) > 1e300:
                continue
        except ZeroDivisionError:
            answer = "divide by zero"
        except OverflowError:
            continue
        out.append([ours, answer])
    return out


PARTS = 1           # browsers running at the same time, each with its share of the tests
TIME_LIMIT = 120    # seconds; a few is normal, but a busy computer can take a while to start a browser


def close_browser(profile):
    """Asks a browser to quit, through its debugging port (one WebSocket message, written by hand)."""
    try:
        with open(os.path.join(profile, "DevToolsActivePort")) as f:
            port, path = f.read().split()[:2]
        with socket.create_connection(("127.0.0.1", int(port)), 5) as s:
            s.sendall((f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                       "Sec-WebSocket-Key: YmFja3N0aXRjaC10ZXN0cw==\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
            s.recv(4096)
            message = b'{"id":1,"method":"Browser.close"}'
            s.sendall(bytes([0x81, 0x80 | len(message), 0, 0, 0, 0]) + message)
            s.settimeout(5)
            while s.recv(4096):          # wait until the browser hangs up
                pass
    except (OSError, ValueError):
        pass


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"     # Python's default, HTTP/1.0, can stall big downloads halfway on Windows
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}
    results, current, finished = {}, {}, threading.Event()
    expressions = None

    def do_GET(self):
        if self.path == "/dev/expressions.json":
            body = Handler.expressions
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            super().do_GET()

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/dev/starting":
            Handler.current[data["part"]] = data["name"]
        else:
            Handler.results[data["part"]] = data
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()
        if len(Handler.results) == PARTS:
            Handler.finished.set()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")      # always test the newest files
        super().end_headers()

    def log_message(self, *args):
        pass


def main():
    began = time.time()
    if "--serve" in sys.argv:
        Handler.expressions = json.dumps(random_expressions()).encode()
        print("Open http://127.0.0.1:8850/dev/tests.html?report (Ctrl+C to stop)", flush=True)
        http.server.ThreadingHTTPServer(("127.0.0.1", 8850), functools.partial(Handler, directory=ROOT)).serve_forever()
    browser = next((b for b in BROWSERS if b and os.path.exists(b)), None)
    if not browser:
        sys.exit("No Edge or Chrome found: set BROWSER, or open dev/tests.html yourself.")
    Handler.expressions = json.dumps(random_expressions()).encode()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=ROOT))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    folder = tempfile.mkdtemp(prefix="backstitch-tests-")
    processes = []
    try:
        for part in range(1, PARTS + 1):
            processes.append(subprocess.Popen(
                [browser, "--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", f"--user-data-dir={os.path.join(folder, str(part))}",
                 f"http://127.0.0.1:{server.server_port}/dev/tests.html?report&part={part}/{PARTS}"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        finished = Handler.finished.wait(TIME_LIMIT)
    finally:
        for part, process in enumerate(processes, 1):
            close_browser(os.path.join(folder, str(part)))
            if process.poll() is None:
                process.terminate()
        shutil.rmtree(folder, ignore_errors=True)

    encoding = sys.stdout.encoding or "utf-8"
    for part in sorted(Handler.results):
        print(Handler.results[part]["log"].encode(encoding, "replace").decode(encoding))
    for part in range(1, PARTS + 1):
        if part not in Handler.results:
            print(f"STUCK part {part}, in: {Handler.current.get(part, 'loading the page')}".encode(encoding, "replace").decode(encoding))
    passed = sum(r["passed"] for r in Handler.results.values())
    failed = sum(r["failed"] for r in Handler.results.values())
    print(f"{passed} passed, {failed} failed" + ("" if finished else ", and some never finished") + f" ({time.time() - began:.0f} s)")
    sys.exit(0 if finished and not failed else 1)


if __name__ == "__main__":
    main()
