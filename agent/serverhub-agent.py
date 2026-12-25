#!/usr/bin/env python3
"""
ServerHub Lightweight Remote Telemetry Agent (Cross-Platform Python 3)
Zero external packages. File size ~10 KB, typical RAM ~14-18 MB.

Usage:
  SERVERHUB_AGENT_TOKEN="your-secret" python3 serverhub-agent.py --port 9109
"""
import argparse
import datetime
import hmac
import http.server
import json
import os
import platform
import pwd
import shutil
import socket
import sys
import time

AGENT_VERSION = "1.0.0"
_prev_cpu = None
_TOKEN = ""
_PORT = 9109


def read_self_rss_bytes() -> int:
    try:
        if os.path.exists("/proc/self/status"):
            with open("/proc/self/status", "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("VmRSS:"):
                        return int(line.split()[1]) * 1024
        import resource
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return rss if sys.platform == "darwin" else rss * 1024
    except Exception:
        return 0


def read_os_name() -> str:
    if os.path.exists("/etc/os-release"):
        try:
            with open("/etc/os-release", "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("PRETTY_NAME="):
                        return line.split("=", 1)[1].strip().strip('"')
        except Exception:
            pass
    return f"{platform.system()} {platform.release()}"


def read_cpu_sample():
    if not os.path.exists("/proc/stat"):
        return None
    try:
        with open("/proc/stat", "r", encoding="utf-8") as f:
            parts = f.readline().split()
        if len(parts) < 5 or parts[0] != "cpu":
            return None
        nums = [int(x) for x in parts[1:9]]
        idle = nums[3] + (nums[4] if len(nums) > 4 else 0)
        return sum(nums), idle
    except Exception:
        return None


def read_cpu_pct() -> float:
    global _prev_cpu
    cur = read_cpu_sample()
    if cur is None:
        return 0.0
    if _prev_cpu is None:
        _prev_cpu = cur
        time.sleep(0.08)
        cur = read_cpu_sample()
        if cur is None:
            return 0.0
    dt = max(0, cur[0] - _prev_cpu[0])
    di = max(0, cur[1] - _prev_cpu[1])
    _prev_cpu = cur
    return round(min(100.0, max(0.0, ((dt - di) * 100.0 / dt) if dt else 0.0)), 1)


def read_uptime_sec() -> float:
    try:
        if os.path.exists("/proc/uptime"):
            with open("/proc/uptime", "r", encoding="utf-8") as f:
                return float(f.readline().split()[0])
    except Exception:
        pass
    return 0.0


def read_load_avg():
    try:
        l1, l5, l15 = os.getloadavg()
        return [round(l1, 2), round(l5, 2), round(l15, 2)]
    except Exception:
        return [0.0, 0.0, 0.0]


def read_memory():
    mem_total = mem_avail = swap_total = swap_free = 0
    if os.path.exists("/proc/meminfo"):
        info = {}
        try:
            with open("/proc/meminfo", "r", encoding="utf-8") as f:
                for line in f:
                    parts = line.split(":")
                    if len(parts) == 2:
                        val = parts[1].strip().split()[0]
                        info[parts[0]] = int(val) * 1024
        except Exception:
            pass
        mem_total = info.get("MemTotal", 0)
        mem_avail = info.get("MemAvailable", info.get("MemFree", 0) + info.get("Buffers", 0) + info.get("Cached", 0))
        swap_total = info.get("SwapTotal", 0)
        swap_free = info.get("SwapFree", 0)
    mem_used = max(0, mem_total - mem_avail)
    swap_used = max(0, swap_total - swap_free)
    return (
        {
            "totalBytes": mem_total,
            "usedBytes": mem_used,
            "availableBytes": mem_avail,
            "usagePercent": round((mem_used * 100.0 / mem_total) if mem_total else 0.0, 1),
        },
        {
            "totalBytes": swap_total,
            "usedBytes": swap_used,
            "usagePercent": round((swap_used * 100.0 / swap_total) if swap_total else 0.0, 1),
        },
    )


def read_disk():
    path = "/" if os.name != "nt" else os.environ.get("SystemDrive", "C:\\")
    try:
        usage = shutil.disk_usage(path)
        return {
            "path": path,
            "totalBytes": usage.total,
            "usedBytes": usage.used,
            "availableBytes": usage.free,
            "usagePercent": round((usage.used * 100.0 / usage.total) if usage.total else 0.0, 1),
        }
    except Exception:
        return {"path": path, "totalBytes": 0, "usedBytes": 0, "availableBytes": 0, "usagePercent": 0.0}


def read_net_totals():
    rx = tx = 0
    if not os.path.exists("/proc/net/dev"):
        return {"rxBytes": 0, "txBytes": 0}
    try:
        with open("/proc/net/dev", "r", encoding="utf-8") as f:
            lines = f.readlines()[2:]
        for line in lines:
            if ":" not in line:
                continue
            iface, data = line.split(":", 1)
            if iface.strip() == "lo":
                continue
            cols = data.split()
            if len(cols) >= 9:
                rx += int(cols[0])
                tx += int(cols[8])
    except Exception:
        pass
    return {"rxBytes": rx, "txBytes": tx}


def read_processes(uptime_sec: float, cores: int):
    procs = []
    if not os.path.isdir("/proc"):
        return procs
    clk = os.sysconf("SC_CLK_TCK") if hasattr(os, "sysconf") else 100
    page = os.sysconf("SC_PAGESIZE") if hasattr(os, "sysconf") else 4096
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        pid = int(entry)
        try:
            with open(f"/proc/{pid}/stat", "r", encoding="utf-8") as f:
                raw = f.read()
            lp = raw.find("(")
            rp = raw.rfind(")")
            if lp < 0 or rp <= lp:
                continue
            name = raw[lp + 1 : rp]
            fields = raw[rp + 2 :].split()
            state = fields[0] if fields else "?"
            utime = int(fields[11]) if len(fields) > 11 else 0
            stime = int(fields[12]) if len(fields) > 12 else 0
            starttime = int(fields[19]) if len(fields) > 19 else 0
            rss_pages = int(fields[21]) if len(fields) > 21 else 0
            rss_bytes = max(0, rss_pages * page)
            elapsed = uptime_sec - (starttime / clk)
            cpu_pct = 0.0
            if elapsed > 0.5:
                cpu_pct = min(100.0 * cores, ((utime + stime) / clk / elapsed) * 100.0)
            uid = os.stat(f"/proc/{pid}").st_uid
            try:
                user = pwd.getpwuid(uid).pw_name
            except Exception:
                user = str(uid)
            procs.append({
                "pid": pid,
                "name": name,
                "state": state,
                "user": user,
                "rssBytes": rss_bytes,
                "cpuPercent": round(cpu_pct, 1),
            })
        except Exception:
            continue
    procs.sort(key=lambda x: x["rssBytes"], reverse=True)
    return procs[:40]


def read_ports():
    ports = []
    seen = set()
    for path, proto, is_v6 in (("/proc/net/tcp", "tcp", False), ("/proc/net/tcp6", "tcp6", True)):
        if not os.path.exists(path):
            continue
        try:
            with open(path, "r", encoding="utf-8") as f:
                lines = f.readlines()[1:]
            for line in lines:
                cols = line.split()
                if len(cols) < 10 or cols[3] != "0A":
                    continue
                ip_hex, port_hex = cols[1].split(":")
                port = int(port_hex, 16)
                if is_v6:
                    addr = "::" if ip_hex == "0" * 32 else ("::1" if ip_hex.endswith("01000000") else "ipv6")
                else:
                    addr = socket.inet_ntop(socket.AF_INET, int(ip_hex, 16).to_bytes(4, "little"))
                key = (port, addr, proto)
                if key in seen:
                    continue
                seen.add(key)
                ports.append({"port": port, "address": addr, "protocol": proto, "pid": 0, "process": ""})
        except Exception:
            continue
    ports.sort(key=lambda x: (x["port"], x["protocol"]))
    return ports[:128]


class AgentHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def _send(self, code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/health":
            self._send(200, {
                "ok": True,
                "version": AGENT_VERSION,
                "os": platform.system(),
                "arch": platform.machine(),
                "uptimeSec": int(read_uptime_sec()),
                "agent": {
                    "version": AGENT_VERSION,
                    "runtime": "python3",
                    "rssBytes": read_self_rss_bytes(),
                    "pid": os.getpid(),
                    "port": _PORT,
                },
            })
            return

        if path == "/v1/snapshot":
            auth = self.headers.get("Authorization", "")
            if not auth.lower().startswith("bearer "):
                self._send(401, {"error": "Invalid or missing Bearer token"})
                return
            supplied = auth[7:].strip()
            if not _TOKEN or not hmac.compare_digest(supplied, _TOKEN):
                self._send(401, {"error": "Invalid or missing Bearer token"})
                return
            cores = os.cpu_count() or 1
            uptime = read_uptime_sec()
            mem, swap = read_memory()
            self._send(200, {
                "collectedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "hostname": socket.gethostname(),
                "os": read_os_name(),
                "kernel": platform.release(),
                "arch": platform.machine(),
                "uptimeSec": int(uptime),
                "loadAvg": read_load_avg(),
                "cpu": {"cores": cores, "usagePercent": read_cpu_pct()},
                "memory": mem,
                "swap": swap,
                "disk": read_disk(),
                "network": read_net_totals(),
                "agent": {
                    "version": AGENT_VERSION,
                    "runtime": "python3",
                    "rssBytes": read_self_rss_bytes(),
                    "pid": os.getpid(),
                    "port": _PORT,
                    "os": platform.system(),
                    "arch": platform.machine(),
                },
                "processes": read_processes(uptime, cores),
                "ports": read_ports(),
            })
            return

        self._send(404, {"error": "Not found"})


def main():
    global _TOKEN, _PORT
    parser = argparse.ArgumentParser(description="ServerHub Lightweight Remote Agent")
    parser.add_argument("--host", default=os.environ.get("SERVERHUB_AGENT_HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("SERVERHUB_AGENT_PORT", "9109")))
    parser.add_argument("--token", default=os.environ.get("SERVERHUB_AGENT_TOKEN", ""))
    args = parser.parse_args()

    if not args.token:
        print("ERROR: --token or SERVERHUB_AGENT_TOKEN is required.", file=sys.stderr)
        sys.exit(1)

    _TOKEN = args.token
    _PORT = args.port
    read_cpu_sample()

    server = http.server.ThreadingHTTPServer((args.host, args.port), AgentHandler)
    rss_mb = read_self_rss_bytes() / (1024 * 1024)
    print(f"ServerHub Agent v{AGENT_VERSION} (Python) listening on http://{args.host}:{args.port} (RSS ~{rss_mb:.2f} MB)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
