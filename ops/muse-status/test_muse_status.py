import ipaddress
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).parent))
import muse_status


STARTED_AT = "2026-09-13T10:52:12.960900197Z"
GATEWAY_IP = "192.0.2.1"


def proc_ipv4(value: str) -> str:
    return bytes(reversed(ipaddress.IPv4Address(value).packed)).hex().upper()


def tcp_table(remote_ip: str = GATEWAY_IP, remote_port: int = 443, state: str = "01") -> str:
    remote = f"{proc_ipv4(remote_ip)}:{remote_port:04X}"
    return (
        "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
        f"   0: 050013AC:B2BA {remote} {state} 00000000:00000000 00:00000000 00000000     0        0 29451 1\n"
    )


class FakeDocker:
    def __init__(self, running=True, ready=True):
        self.running = running
        self.ready = ready
        self.container_id = "container-id"
        self.pid = 123
        self.started_at = STARTED_AT
        self.log_calls = 0

    def running_container(self, _project, _service):
        if not self.running:
            raise muse_status.ProbeError("not running")
        return self.container_id

    def state(self, _container_id):
        return {"Running": self.running, "Pid": self.pid, "StartedAt": self.started_at}

    def logs_since(self, _container_id, _started_at, _tail):
        self.log_calls += 1
        return b"Ready!" if self.ready else b"connecting to Discord"


class MuseStatusTests(unittest.TestCase):
    def test_probe_reports_stopped_container_offline(self):
        docker = FakeDocker()
        probe = muse_status.MuseProbe(
            docker,
            muse_status.ProbeConfig(),
            resolver=lambda _host: {GATEWAY_IP},
        )
        with patch.object(docker, "state", return_value={"Running": False, "Pid": 0, "StartedAt": STARTED_AT}):
            self.assertFalse(probe.check(now=100))

    def test_resolver_accepts_only_valid_results_from_a_successful_child(self):
        def resolve(code, output):
            def run(argv, timeout):
                self.assertEqual(argv[-2:], ["--resolve-gateway", "gateway.invalid"])
                self.assertEqual(timeout, muse_status.COMMAND_TIMEOUT)
                return subprocess.CompletedProcess(argv, code, output)

            return muse_status.resolve_gateway("gateway.invalid", run)

        self.assertEqual(resolve(0, b"192.0.2.1\n2001:0db8::1\n192.0.2.1\n"), {GATEWAY_IP, "2001:db8::1"})
        for code, output in [(1, b"192.0.2.1"), (0, b""), (0, b"192.0.2.1\ninvalid"), (0, b"\xff")]:
            with self.subTest(output=output), self.assertRaises(muse_status.ProbeError):
                resolve(code, output)

    def test_gateway_socket_matching_discord_address(self):
        tables = {"tcp": tcp_table(), "tcp6": tcp_table(remote_ip="192.0.2.10")}
        result = muse_status.has_gateway_connection(
            123,
            {GATEWAY_IP},
            reader=lambda path: tables[path.name],
        )
        self.assertTrue(result)

    def test_gateway_socket_missing(self):
        tables = {"tcp": tcp_table(remote_ip="192.0.2.10"), "tcp6": tcp_table(remote_ip="192.0.2.11")}
        result = muse_status.has_gateway_connection(
            123,
            {GATEWAY_IP},
            reader=lambda path: tables[path.name],
        )
        self.assertFalse(result)

    def test_gateway_must_be_established_on_port_443_and_readable(self):
        for table in (tcp_table(remote_port=80), tcp_table(state="02")):
            with self.subTest(table=table):
                self.assertFalse(muse_status.has_gateway_connection(123, {GATEWAY_IP}, lambda _: table))

        def denied(_path):
            raise PermissionError

        with self.assertRaises(muse_status.ProbeError):
            muse_status.has_gateway_connection(123, {GATEWAY_IP}, denied)

    def test_missing_or_ambiguous_container_is_rejected(self):
        for output in (b"", b"first\nsecond\n"):
            with self.subTest(output=output):
                docker = muse_status.DockerClient(lambda *_: subprocess.CompletedProcess([], 0, output, b""))
                with self.assertRaises(muse_status.ProbeError):
                    docker.running_container("project", "service")

    def test_probe_requires_running_ready_container_and_gateway(self):
        docker = FakeDocker()
        probe = muse_status.MuseProbe(
            docker,
            muse_status.ProbeConfig(),
            resolver=lambda _host: {GATEWAY_IP},
        )
        with patch.object(muse_status, "has_gateway_connection", return_value=True):
            self.assertTrue(probe.check(now=100))
        self.assertEqual(docker.log_calls, 1)

        docker.ready = False
        probe = muse_status.MuseProbe(
            docker,
            muse_status.ProbeConfig(),
            resolver=lambda _host: {GATEWAY_IP},
        )
        with patch.object(muse_status, "has_gateway_connection", return_value=True):
            self.assertFalse(probe.check(now=100))

        docker.ready = True
        docker.started_at = "2026-09-13T11:00:00.000000000Z"
        with patch.object(muse_status, "has_gateway_connection", return_value=False):
            self.assertFalse(probe.check(now=101))
        self.assertEqual(docker.log_calls, 3)

    def test_probe_fails_closed_for_dns_and_docker_errors(self):
        probe = muse_status.MuseProbe(
            FakeDocker(),
            muse_status.ProbeConfig(),
            resolver=lambda _host: (_ for _ in ()).throw(muse_status.ProbeError("dns")),
        )
        with patch.object(muse_status, "has_gateway_connection", return_value=True):
            with self.assertRaises(muse_status.ProbeError):
                probe.check(now=100)

        def failed_runner(_argv, _timeout):
            return subprocess.CompletedProcess([], 1, b"", b"error")

        with self.assertRaises(muse_status.ProbeError):
            muse_status.DockerClient(runner=failed_runner).running_container("docker-compose", "muse")

    def test_docker_logs_include_stderr(self):
        def runner(_argv, _timeout):
            return subprocess.CompletedProcess([], 0, b"stdout", b" Ready!")

        logs = muse_status.DockerClient(runner=runner).logs_since("id", STARTED_AT)
        self.assertTrue(muse_status._has_ready_marker(logs))

    def test_marker_cannot_span_streams_or_match_part_of_a_word(self):
        for out, err in ((b"Rea", b"dy!"), (b"NotReady!", b""), (b"", b"Ready!later")):
            with self.subTest(out=out, err=err):
                docker = muse_status.DockerClient(lambda *_: subprocess.CompletedProcess([], 0, out, err))
                self.assertFalse(muse_status._has_ready_marker(docker.logs_since("id", STARTED_AT)))

    def test_only_a_ready_line_counts(self):
        self.assertFalse(muse_status._has_ready_marker(b"Not Ready!\nerror mentioning Ready!\n"))
        for symbol in ("✔", "✓", "√"):
            line = f"starting\r\x1b[32m{symbol}\x1b[39m Ready! Invite the bot with an example\r\n"
            self.assertTrue(muse_status._has_ready_marker(line.encode()))

    @patch.object(muse_status, "has_gateway_connection", return_value=True)
    def test_retained_marker_rotation_and_cold_start(self, connection):
        lines = [b"Ready! Invite the bot"] + [b"activity"] * 501
        tails = []

        def runner(argv, timeout):
            self.assertEqual(argv[argv.index("--since") + 1], STARTED_AT)
            self.assertEqual(timeout, muse_status.COMMAND_TIMEOUT)
            tails.append(int(argv[argv.index("--tail") + 1]))
            return subprocess.CompletedProcess(argv, 0, b"\n".join(lines[-tails[-1]:]), b"")

        docker = FakeDocker()
        docker.logs_since = muse_status.DockerClient(runner).logs_since
        probe = muse_status.MuseProbe(docker, muse_status.ProbeConfig(), lambda _: {GATEWAY_IP})
        self.assertTrue(probe.check())
        lines.clear()
        self.assertTrue(probe.check())
        connection.return_value = False
        self.assertFalse(probe.check())
        connection.return_value = True
        cold = muse_status.MuseProbe(docker, muse_status.ProbeConfig(), lambda _: {GATEWAY_IP})
        self.assertFalse(cold.check())
        self.assertFalse(cold.check())
        self.assertEqual(tails, [2000, 2000, 500])

    def test_identity_change_during_or_between_samples_requires_a_new_marker(self):
        for field, value in (("container_id", "other"), ("pid", 456), ("started_at", "2026-09-14T01:00:00Z")):
            for during in (True, False):
                with self.subTest(field=field, during=during):
                    docker = FakeDocker()
                    probe = muse_status.MuseProbe(docker, muse_status.ProbeConfig(), lambda _: {GATEWAY_IP})

                    def change_instance(*_):
                        setattr(docker, field, value)
                        docker.ready = False
                        return True

                    with patch.object(muse_status, "has_gateway_connection", return_value=True) as gateway:
                        self.assertTrue(probe.check())
                        if during:
                            gateway.side_effect = change_instance
                            self.assertFalse(probe.check())
                            gateway.side_effect = None
                        else:
                            change_instance()
                        self.assertFalse(probe.check())
                        docker.ready = True
                        self.assertTrue(probe.check())

    def test_invalid_or_inactive_state_is_never_ready(self):
        docker = FakeDocker()
        probe = muse_status.MuseProbe(docker, muse_status.ProbeConfig(), lambda _: {GATEWAY_IP})
        for invalid in ({"Pid": True}, {"Pid": 0}, {"StartedAt": "bad"}, {"StartedAt": "0001-01-01T00:00:00Z"}):
            with self.subTest(invalid=invalid), patch.object(docker, "state", return_value=docker.state("") | invalid):
                with self.assertRaises(muse_status.ProbeError):
                    probe.check()
        for flag in ("Paused", "Dead", "Restarting"):
            with self.subTest(flag=flag), patch.object(docker, "state", return_value=docker.state("") | {flag: True}):
                self.assertFalse(probe.check())
        self.assertEqual(docker.log_calls, 0)

    def test_invalid_intervals_fall_back_to_defaults(self):
        for name, default in (("MUSE_POLL_INTERVAL", 5), ("MUSE_STATUS_MAX_AGE", 15)):
            for invalid in ("", "oops", "-1", "0", "nan", "inf", "-inf", "1e999", "1e100", "1e-100"):
                with self.subTest(name=name, invalid=invalid), patch.dict(os.environ, {name: invalid}):
                    self.assertEqual(muse_status._env_float(name, default), default)
            with patch.dict(os.environ, {name: "1.25"}):
                self.assertEqual(muse_status._env_float(name, default), 1.25)

    def test_status_store_expires(self):
        store = muse_status.StatusStore(max_age=15)
        store.update(True, now=100)
        self.assertTrue(store.online(now=115))
        self.assertFalse(store.online(now=116))


class UnixHealthTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "status.sock"
        self.store = muse_status.StatusStore()

    def start_server(self):
        server = muse_status.UnixHTTPServer(str(self.path), self.store)
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)

    def connect(self):
        client = socket.socket(socket.AF_UNIX)
        self.addCleanup(client.close)
        client.settimeout(1)
        client.connect(str(self.path))
        return client

    def request(self, method="GET", target="/health"):
        with self.connect() as client:
            client.sendall(f"{method} {target} HTTP/1.1\r\nHost: local\r\n\r\n".encode())
            with client.makefile("rb") as stream:
                head, body = stream.read().split(b"\r\n\r\n", 1)
        lines = head.splitlines()
        status = int(lines[0].split()[1])
        headers = dict(line.split(b": ", 1) for line in lines[1:])
        return status, headers, body

    def test_http_contract(self):
        self.start_server()
        cases = ((True, "/health?x=1", 200, "online"), (False, "/health", 503, "offline"),
                 (True, "/", 404, "not_found"))
        for online, target, code, label in cases:
            with self.subTest(target=target):
                self.store.update(online)
                status, headers, body = self.request("GET", target)
                self.assertEqual(status, code)
                self.assertEqual(json.loads(body), {"status": label})
                self.assertEqual(headers[b"Content-Type"], b"application/json; charset=utf-8")
                self.assertEqual(int(headers[b"Content-Length"]), len(body))
                status, head, body = self.request("HEAD", target)
                self.assertEqual((status, body), (code, b""))
                for name in (b"Content-Type", b"Content-Length"):
                    self.assertEqual(head[name], headers[name])
        status, headers, body = self.request("OPTIONS", "/health?x=1")
        self.assertEqual((status, body), (204, b""))
        self.assertNotIn(b"Content-Length", headers)
        self.assertEqual(self.request("OPTIONS", "/")[0], 404)

    def test_partial_request_remains_open_during_fast_get(self):
        self.start_server()
        with self.connect() as slow:
            slow.sendall(b"GET /health HTTP/1.1\r\nHost: loca")
            # The second request has a 1 s timeout, below the 2 s client deadline.
            self.assertEqual(self.request()[0], 503)
            self.store.update(True)
            slow.sendall(b"l\r\n\r\n")
            self.assertIn(b" 200 ", slow.recv(128).splitlines()[0])

    @patch.object(muse_status, "MAX_CLIENTS", 1)
    @patch.object(muse_status, "REQUEST_TIMEOUT", 0.3)
    def test_over_capacity_and_trickling_client_release_slot(self):
        self.start_server()
        with self.connect() as slow:
            slow.sendall(b"GET /he")
            with self.connect() as excess:
                self.assertEqual(excess.recv(1), b"")
            deadline = time.monotonic() + 1.5
            while time.monotonic() < deadline:
                try:
                    slow.sendall(b"a")
                except ConnectionError:
                    break
                time.sleep(0.03)
            else:
                self.fail("connection outlived its deadline")
        self.assertEqual(self.request()[0], 503)

    def test_stalled_dns_expires_and_late_success_stays_offline(self):
        entered, release, stop = threading.Event(), threading.Event(), threading.Event()

        def resolve(_host):
            entered.set()
            release.wait(3)
            return {GATEWAY_IP}

        self.start_server()
        probe = muse_status.MuseProbe(FakeDocker(), muse_status.ProbeConfig(), resolve)
        worker = threading.Thread(target=muse_status._run_probe_loop, args=(probe, self.store, 5, stop), daemon=True)
        with (
            patch.object(muse_status, "time") as clock,
            patch.object(muse_status, "has_gateway_connection", return_value=True),
        ):
            clock.monotonic.return_value = 100
            self.store.update(True)
            worker.start()
            try:
                self.assertTrue(entered.wait(1))
                self.assertEqual(self.request()[0], 200)
                clock.monotonic.return_value = 116
                self.assertEqual(self.request()[0], 503)
            finally:
                stop.set()
                release.set()
                worker.join(1)
            self.assertFalse(worker.is_alive())
            self.assertEqual(self.request()[0], 503)

    def test_dependency_failure_replaces_success_without_leaking_details(self):
        self.start_server()
        for error in (PermissionError("private"), subprocess.TimeoutExpired("private", 3)):
            stop = threading.Event()

            def fail(*_):
                stop.set()
                raise error

            self.store.update(True)
            probe = muse_status.MuseProbe(muse_status.DockerClient(fail), muse_status.ProbeConfig())
            with self.subTest(error=error), self.assertLogs(level="WARNING") as logs:
                muse_status._run_probe_loop(probe, self.store, 5, stop)
                self.assertNotIn("private", str(logs.output))
                status, _, body = self.request()
                self.assertEqual((status, json.loads(body)), (503, {"status": "offline"}))

    def test_entry_point_reaps_stuck_dns_and_recovers_without_restart(self):
        root = self.path.parent
        docker = root / "docker"
        docker.write_text(
            "#!/bin/sh\n"
            'case "$1" in\n'
            "  ps) echo container-id ;;\n"
            f"  inspect) echo '{json.dumps(FakeDocker().state(''))}' ;;\n"
            "  logs) echo 'Ready!' ;;\n"
            "  *) exit 1 ;;\n"
            "esac\n"
        )
        docker.chmod(0o700)
        # Intercept the blocking libc call in whichever interpreter makes it.
        # Each stuck call stays stuck even when later lookups are allowed.
        (root / "sitecustomize.py").write_text(f"""
import os, signal, socket
from pathlib import Path

def lookup(host, port, **kwargs):
    assert (host, port) == ("gateway.invalid", 443)
    if Path("stall").exists():
        with open("stalled", "a") as log:
            print(os.getpid(), file=log)
        while True:
            signal.pause()
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("{GATEWAY_IP}", port))]

socket.getaddrinfo = lookup
read = Path.read_text
def table(path, *args, **kwargs):
    if path == Path("/proc/123/net/tcp"):
        return {tcp_table()!r}
    if path == Path("/proc/123/net/tcp6"):
        return ""
    return read(path, *args, **kwargs)
Path.read_text = table
""")
        env = dict(os.environ, PATH=str(root), PYTHONPATH=str(root), MUSE_GATEWAY_HOST="gateway.invalid",
                   MUSE_STATUS_SOCKET=str(self.path), MUSE_POLL_INTERVAL="0.15", MUSE_STATUS_MAX_AGE="2")
        with subprocess.Popen([sys.executable, "-B", muse_status.__file__], env=env, cwd=root,
                              start_new_session=True, stderr=subprocess.PIPE) as process:
            def wait_for(condition, seconds=3):
                deadline = time.monotonic() + seconds
                while not condition():
                    self.assertIsNone(process.poll())
                    self.assertLess(time.monotonic(), deadline, "probe failed to make progress")
                    time.sleep(0.05)

            def stalled():
                log = root / "stalled"
                return [int(pid) for pid in log.read_text().splitlines()] if log.exists() else []

            try:
                wait_for(lambda: self.path.is_socket() and self.request()[0] == 200)
                (root / "stall").touch()
                wait_for(lambda: len(stalled()) == 1)
                wait_for(lambda: self.request("HEAD")[0] == 503)
                wait_for(lambda: len(stalled()) == 2, muse_status.COMMAND_TIMEOUT + 2)
                self.assertEqual(self.request()[0], 503)
                (root / "stall").unlink()
                wait_for(lambda: self.request()[0] == 200, muse_status.COMMAND_TIMEOUT + 2)
                self.assertEqual(self.request("HEAD")[0], 200)
                for pid in stalled():
                    with self.assertRaises(ProcessLookupError):
                        os.kill(pid, 0)
                (root / "stall").touch()
                wait_for(lambda: len(stalled()) == 3)
                process.terminate()
                self.assertEqual(process.wait(timeout=4), 0)
                self.assertFalse(self.path.exists())
                with self.assertRaises(ProcessLookupError):
                    os.kill(stalled()[-1], 0)
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)

    def test_entry_point_serves_while_first_docker_call_blocks_and_exits_on_sigterm(self):
        docker = self.path.parent / "docker"
        docker.write_text(
            f"#!{sys.executable}\n"
            "from pathlib import Path\nimport time\n"
            "Path('waiting').touch()\ntime.sleep(10)\n"
        )
        docker.chmod(0o700)
        env = dict(os.environ, PATH=str(self.path.parent), MUSE_STATUS_SOCKET=str(self.path))
        with subprocess.Popen(
            [sys.executable, "-B", muse_status.__file__], env=env, cwd=self.path.parent,
            start_new_session=True, stderr=subprocess.PIPE,
        ) as process:
            try:
                deadline = time.monotonic() + 2
                while not (self.path.parent / "waiting").exists():
                    self.assertIsNone(process.poll())
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(0.01)
                status, _, body = self.request()
                self.assertEqual((status, json.loads(body)), (503, {"status": "offline"}))
                os.killpg(process.pid, signal.SIGTERM)
                self.assertEqual(process.wait(timeout=2), 0)
                self.assertFalse(self.path.exists())
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)

    def test_socket_lifecycle(self):
        with socket.socket(socket.AF_UNIX) as stale:
            stale.bind(str(self.path))
        with muse_status.UnixHTTPServer(str(self.path), self.store):
            with self.assertRaises(muse_status.ProbeError):
                muse_status.UnixHTTPServer(str(self.path), self.store)
            self.assertTrue(self.path.is_socket())
            self.path.unlink()
            self.path.write_text("replacement")
        with self.assertRaises(muse_status.ProbeError):
            muse_status.UnixHTTPServer(str(self.path), self.store)
        self.assertEqual(self.path.read_text(), "replacement")
        self.path.unlink()
        self.path.symlink_to("missing")
        with self.assertRaises(muse_status.ProbeError):
            muse_status.UnixHTTPServer(str(self.path), self.store)
        self.assertTrue(self.path.is_symlink())

    def test_caddy_and_unit_contract(self):
        directory = Path(muse_status.__file__).parent
        unit = (directory / "muse-status.service").read_text()
        caddy = (directory / "Caddyfile").read_text()
        self.assertIn(f"MUSE_STATUS_SOCKET={muse_status.DEFAULT_SOCKET}", unit)
        self.assertNotIn("Requires=docker.service", unit)
        self.assertIn(f"reverse_proxy unix/{muse_status.DEFAULT_SOCKET}", caddy)
        self.assertIn("@health path /health", caddy)
        self.assertIn("method OPTIONS", caddy)
        self.assertIn('respond "" 204', caddy)
        self.assertIn(r'respond "{\"status\":\"offline\"}" 503', caddy.split("handle_errors {")[1])
        for header in ('Access-Control-Allow-Origin "*"', 'Access-Control-Allow-Methods "GET, HEAD, OPTIONS"',
                       'Cache-Control "no-store"'):
            self.assertEqual(caddy.count(header), 3)


if __name__ == "__main__":
    unittest.main()
