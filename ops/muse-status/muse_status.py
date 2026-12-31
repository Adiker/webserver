#!/usr/bin/env python3
"""Expose a small, read-only readiness check for the local Muse container."""

from __future__ import annotations

import http.server
import ipaddress
import json
import logging
import math
import os
from pathlib import Path
import re
import signal
import socket
import socketserver
import stat
import subprocess
import sys
import threading
import time
from contextlib import suppress
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import urlsplit


READY_MARKER = re.compile(r"^(?:[✔✓√]\s+)?Ready!(?:\s|$)")
ESTABLISHED = "01"
GATEWAY_PORT = 443
DEFAULT_SOCKET = "/run/muse-status/status.sock"
DEFAULT_PROJECT = "docker-compose"
DEFAULT_SERVICE = "muse"
DEFAULT_GATEWAY = "gateway.discord.gg"
DEFAULT_INTERVAL = 5.0
DEFAULT_MAX_AGE = 15.0
COMMAND_TIMEOUT = 3.0
MAX_CLIENTS = 8
REQUEST_TIMEOUT = 2.0


class ProbeError(RuntimeError):
    """A probe dependency could not be checked safely."""


def _as_bytes(value: bytes | str | None) -> bytes:
    if value is None:
        return b""
    return value if isinstance(value, bytes) else value.encode()


def _has_ready_marker(logs: bytes) -> bool:
    # Muse prints a success symbol and may append an invite. Ignore mentions
    # in other messages, including "Not Ready!" and command output.
    for line in logs.splitlines():
        if b"Ready!" in line:
            plain = re.sub(rb"\x1b\[[0-9;]*m", b"", line).strip()
            if READY_MARKER.match(plain.decode(errors="replace")):
                return True
    return False


def _run_command(argv: list[str], timeout: float = COMMAND_TIMEOUT) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(argv, check=False, capture_output=True, timeout=timeout)


def _parse_started_at(value: str) -> float:
    try:
        started = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if started.tzinfo is None or started.year == 1:
            raise ValueError
        return started.timestamp()
    except (ValueError, OverflowError, OSError) as exc:
        raise ProbeError("invalid container start timestamp") from exc


class DockerClient:
    def __init__(self, runner=_run_command, timeout: float = COMMAND_TIMEOUT):
        self._runner = runner
        self._timeout = timeout

    def _call(self, *args: str) -> bytes:
        try:
            result = self._runner(["docker", *args], self._timeout)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise ProbeError("docker command failed") from exc

        if result.returncode != 0:
            raise ProbeError("docker command returned an error")
        return _as_bytes(result.stdout)

    def running_container(self, project: str, service: str) -> str:
        output = self._call(
            "ps",
            "--no-trunc",
            "--filter",
            f"label=com.docker.compose.project={project}",
            "--filter",
            f"label=com.docker.compose.service={service}",
            "--format",
            "{{.ID}}",
        )
        container_ids = [line.strip() for line in output.decode(errors="replace").splitlines() if line.strip()]
        if len(container_ids) != 1:
            raise ProbeError("expected exactly one running Muse container")
        return container_ids[0]

    def state(self, container_id: str) -> dict:
        output = self._call("inspect", "--format", "{{json .State}}", container_id)
        try:
            state = json.loads(output.decode())
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ProbeError("invalid Docker state") from exc
        if not isinstance(state, dict):
            raise ProbeError("invalid Docker state shape")
        return state

    def logs_since(self, container_id: str, started_at: str, tail: int = 500) -> bytes:
        try:
            result = self._runner(
                ["docker", "logs", "--since", started_at, "--tail", str(tail), container_id],
                self._timeout,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise ProbeError("docker logs failed") from exc
        if result.returncode != 0:
            raise ProbeError("docker logs returned an error")
        return _as_bytes(result.stdout) + b"\n" + _as_bytes(result.stderr)


def _lookup_gateway(hostname: str) -> None:
    records = socket.getaddrinfo(hostname, GATEWAY_PORT, type=socket.SOCK_STREAM)
    for record in records:
        print(record[4][0].split("%", 1)[0])


def resolve_gateway(hostname: str, runner=_run_command) -> set[str]:
    # getaddrinfo has no portable timeout. Keep exactly one lookup in flight
    # and let subprocess.run kill and reap it before the next poll.
    try:
        result = runner([sys.executable, "-B", __file__, "--resolve-gateway", hostname], COMMAND_TIMEOUT)
        if result.returncode:
            raise ProbeError("gateway DNS lookup failed")
        addresses = {str(ipaddress.ip_address(line)) for line in result.stdout.decode("ascii").splitlines()}
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise ProbeError("gateway DNS lookup failed") from exc
    if not addresses:
        raise ProbeError("gateway DNS lookup returned no addresses")
    return addresses


def _decode_proc_address(value: str, ipv6: bool) -> str:
    raw = bytes.fromhex(value)
    if ipv6:
        if len(raw) != 16:
            raise ValueError("invalid IPv6 address")
        raw = b"".join(raw[index:index + 4][::-1] for index in range(0, 16, 4))
        return str(ipaddress.IPv6Address(raw))
    if len(raw) != 4:
        raise ValueError("invalid IPv4 address")
    return str(ipaddress.IPv4Address(raw[::-1]))


def _has_gateway_socket(table: str, gateway_addresses: set[str], ipv6: bool) -> bool:
    for line in table.splitlines()[1:]:
        fields = line.split()
        if len(fields) < 4 or fields[3] != ESTABLISHED:
            continue
        try:
            remote_address, remote_port = fields[2].rsplit(":", 1)
            if int(remote_port, 16) != GATEWAY_PORT:
                continue
            address = _decode_proc_address(remote_address, ipv6)
        except (ValueError, IndexError):
            continue
        if address in gateway_addresses:
            return True
    return False


def has_gateway_connection(pid: int, gateway_addresses: set[str], reader=Path.read_text) -> bool:
    if pid <= 0:
        raise ProbeError("invalid Muse process id")

    tables = []
    for suffix in ("tcp", "tcp6"):
        path = Path(f"/proc/{pid}/net/{suffix}")
        try:
            tables.append((reader(path), suffix == "tcp6"))
        except OSError as exc:
            raise ProbeError("cannot read Muse network namespace") from exc

    return any(_has_gateway_socket(table, gateway_addresses, ipv6) for table, ipv6 in tables)


@dataclass(frozen=True)
class ProbeConfig:
    project: str = DEFAULT_PROJECT
    service: str = DEFAULT_SERVICE
    gateway: str = DEFAULT_GATEWAY


class MuseProbe:
    def __init__(self, docker: DockerClient, config: ProbeConfig, resolver=resolve_gateway):
        self._docker = docker
        self._config = config
        self._resolver = resolver
        self._instance: tuple[str, str, int] | None = None
        self._ready = False

    def _running_instance(self) -> tuple[str, str, int] | None:
        container_id = self._docker.running_container(self._config.project, self._config.service)
        state = self._docker.state(container_id)
        if state.get("Running") is not True or any(state.get(k) for k in ("Paused", "Restarting", "Dead")):
            return None

        started_at = state.get("StartedAt")
        pid = state.get("Pid")
        if not isinstance(started_at, str) or type(pid) is not int or pid <= 0:
            raise ProbeError("incomplete Docker state")
        _parse_started_at(started_at)
        return container_id, started_at, pid

    def check(self, now: float | None = None) -> bool:
        instance = self._running_instance()
        if instance is None:
            self._instance = None
            return False
        container_id, started_at, pid = instance
        if instance != self._instance or not self._ready:
            # Look further back once per start, then keep regular polls small.
            tail = 2000 if instance != self._instance else 500
            logs = self._docker.logs_since(container_id, started_at, tail)
            self._instance = instance
            self._ready = _has_ready_marker(logs)
        if not self._ready:
            return False
        gateway_ips = set(self._resolver(self._config.gateway))
        if not has_gateway_connection(pid, gateway_ips):
            return False
        # A PID can be reused between inspect and the /proc reads.
        if self._running_instance() != instance:
            self._instance = None
            return False
        return True


class StatusStore:
    def __init__(self, max_age: float = DEFAULT_MAX_AGE):
        self._max_age = max_age
        self._online = False
        self._checked_at = 0.0
        self._lock = threading.Lock()

    def update(self, online: bool, now: float | None = None) -> None:
        with self._lock:
            self._online = bool(online)
            self._checked_at = time.monotonic() if now is None else now

    def online(self, now: float | None = None) -> bool:
        with self._lock:
            current = time.monotonic() if now is None else now
            return self._online and 0 <= current - self._checked_at <= self._max_age


class StatusHandler(http.server.BaseHTTPRequestHandler):
    server_version = "muse-status"
    sys_version = ""

    def handle(self) -> None:
        # A peer can disconnect or reach its deadline during a write.
        with suppress(ConnectionError):
            super().handle()

    def _respond(self, status: int, payload: bytes = b"") -> None:
        self.send_response(status)
        if status != 204:
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD" and payload:
            self.wfile.write(payload)

    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        if urlsplit(self.path).path != "/health":
            self._respond(404, b'{"status":"not_found"}\n')
            return
        online = self.server.status_store.online()
        payload = (b'{"status":"online"}\n' if online else b'{"status":"offline"}\n')
        self._respond(200 if online else 503, payload)

    do_HEAD = do_GET

    def do_OPTIONS(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        if urlsplit(self.path).path == "/health":
            self._respond(204)
            return
        self._respond(404, b'{"status":"not_found"}\n')

    def log_message(self, _format: str, *_args) -> None:
        return


class UnixHTTPServer(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True
    request_queue_size = MAX_CLIENTS

    def __init__(self, socket_path: str, status_store: StatusStore):
        self.status_store = status_store
        self._clients: dict[socket.socket, float] = {}
        self._lock = threading.Lock()
        self._bound = None
        _prepare_socket(socket_path)
        super().__init__(socket_path, StatusHandler)

    def server_bind(self):
        super().server_bind()
        self._bound = os.lstat(self.server_address)

    def verify_request(self, request, client_address):
        # Reject excess clients before ThreadingMixIn allocates a thread.
        with self._lock:
            if len(self._clients) >= MAX_CLIENTS:
                return False
            self._clients[request] = time.monotonic() + REQUEST_TIMEOUT
            return True

    def shutdown_request(self, request):
        with self._lock:
            self._clients.pop(request, None)
        super().shutdown_request(request)

    def service_actions(self, closing=False):
        # Enforce an absolute deadline even if bytes keep trickling in.
        now = time.monotonic()
        with self._lock:
            for client, deadline in self._clients.items():
                if closing or now >= deadline:
                    with suppress(OSError):
                        client.shutdown(socket.SHUT_RDWR)

    def server_close(self):
        self.service_actions(closing=True)
        super().server_close()
        if self._bound is not None:
            _unlink_socket(Path(self.server_address), self._bound)
            self._bound = None


def _unlink_socket(path: Path, expected: os.stat_result) -> None:
    with suppress(FileNotFoundError):
        if os.path.samestat(path.lstat(), expected):
            path.unlink()


def _prepare_socket(socket_path: str) -> None:
    path = Path(socket_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        existing = path.lstat()
    except FileNotFoundError:
        return
    if not stat.S_ISSOCK(existing.st_mode):
        raise ProbeError("status socket path is not a socket")
    with socket.socket(socket.AF_UNIX) as client:
        client.setblocking(False)
        try:
            client.connect(socket_path)
        except ConnectionRefusedError:
            _unlink_socket(path, existing)
        else:
            raise ProbeError("status socket already in use")


def _env_float(name: str, default: float) -> float:
    try:
        value = float(os.environ.get(name, default))
    except ValueError:
        return default
    return value if math.isfinite(value) and 0.1 <= value <= 300 else default


def _run_probe_loop(probe: MuseProbe, store: StatusStore, interval: float, stop: threading.Event) -> None:
    while not stop.is_set():
        started = time.monotonic()
        try:
            online = probe.check()
        except Exception as exc:  # fail closed; do not expose probe details publicly
            logging.warning("Muse probe unavailable: %s", type(exc).__name__)
            online = False
        # A long DNS lookup must not give an old sample a fresh lifetime.
        store.update(online, now=started)
        stop.wait(interval)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    socket_path = os.environ.get("MUSE_STATUS_SOCKET", DEFAULT_SOCKET)
    config = ProbeConfig(
        project=os.environ.get("MUSE_COMPOSE_PROJECT", DEFAULT_PROJECT),
        service=os.environ.get("MUSE_COMPOSE_SERVICE", DEFAULT_SERVICE),
        gateway=os.environ.get("MUSE_GATEWAY_HOST", DEFAULT_GATEWAY),
    )
    interval = _env_float("MUSE_POLL_INTERVAL", DEFAULT_INTERVAL)
    max_age = _env_float("MUSE_STATUS_MAX_AGE", DEFAULT_MAX_AGE)
    store = StatusStore(max_age=max_age)
    stop = threading.Event()

    def run(argv, timeout):
        # On shutdown, finish reaping the current child but start no others.
        if stop.is_set():
            raise ProbeError("probe stopping")
        return _run_command(argv, timeout)

    probe = MuseProbe(DockerClient(run), config, resolver=lambda host: resolve_gateway(host, run))
    with UnixHTTPServer(socket_path, store) as server:
        thread = threading.Thread(
            target=_run_probe_loop,
            args=(probe, store, interval, stop),
            name="muse-probe",
        )
        previous = signal.signal(signal.SIGTERM, signal.default_int_handler)
        try:
            thread.start()
            server.serve_forever(poll_interval=0.2)
        except KeyboardInterrupt:
            pass
        finally:
            stop.set()
            signal.signal(signal.SIGTERM, previous)
            if thread.is_alive():
                thread.join()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--resolve-gateway":
        _lookup_gateway(sys.argv[2])
    elif len(sys.argv) == 1:
        main()
    else:
        sys.exit(2)
