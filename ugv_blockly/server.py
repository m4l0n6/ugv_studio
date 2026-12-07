#!/usr/bin/env python3
"""
UGV Rover PT Jetson Orin — Blockly Visual Control Server (MVP v1)
- Runs with Python standard library (zero pip dependencies required on Windows/Linux).
- Auto-detects Jetson UART (/dev/ttyTHS1 or /dev/ttyTHS0) via pyserial or Waveshare base_ctrl.
- Automatically falls back to Mock Simulation Mode on PC/laptop when UART hardware is absent.
- Optional live MJPEG camera stream via OpenCV (/video_feed) when cv2 + camera are available.
"""

import argparse
import json
import math
import mimetypes
import os
import re
import sys
import threading
import time
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
TEMPLATES_DIR = BASE_DIR / "templates"
PRESETS_DIR = BASE_DIR / "presets"
CALIB_PATH = BASE_DIR / "config_calib.json"

PRESETS_DIR.mkdir(parents=True, exist_ok=True)

# Allow importing Waveshare's base_ctrl.py if placed inside ~/ugv_jetson/ugv_blockly
for candidate in [BASE_DIR.parent, Path.home() / "ugv_jetson"]:
    if candidate.exists() and str(candidate) not in sys.path:
        sys.path.insert(0, str(candidate))

DEFAULT_CALIB = {
    "uart_port": "/dev/ttyTHS1",
    "baud_rate": 115200,
    "main_type": 2,
    "module_type": 0,
    "l_rate": 1.0,
    "r_rate": 1.0,
    "default_speed": 0.35,
    "turn_speed": 0.30,
    "turn_sec_per_90": 1.1,
}


def load_calib() -> dict:
    data = dict(DEFAULT_CALIB)
    if CALIB_PATH.exists():
        try:
            with CALIB_PATH.open("r", encoding="utf-8") as f:
                saved = json.load(f)
            if isinstance(saved, dict):
                data.update(saved)
        except Exception:
            pass
    return data


def save_calib(calib: dict) -> dict:
    merged = load_calib()
    for key in DEFAULT_CALIB:
        if key in calib:
            if key in ("uart_port",):
                merged[key] = str(calib[key]).strip() or DEFAULT_CALIB[key]
            elif key in ("baud_rate", "main_type", "module_type"):
                merged[key] = int(calib[key])
            else:
                merged[key] = float(calib[key])
    # Clamp safe limits
    merged["l_rate"] = max(0.5, min(1.5, merged["l_rate"]))
    merged["r_rate"] = max(0.5, min(1.5, merged["r_rate"]))
    merged["default_speed"] = max(0.1, min(1.0, merged["default_speed"]))
    merged["turn_speed"] = max(0.1, min(0.8, merged["turn_speed"]))
    merged["turn_sec_per_90"] = max(0.2, min(5.0, merged["turn_sec_per_90"]))
    with CALIB_PATH.open("w", encoding="utf-8") as f:
        json.dump(merged, f, indent=2, ensure_ascii=False)
    return merged


class RobotHardware:
    """Thin hardware wrapper over ESP32 JSON UART with automatic Mock fallback."""

    def __init__(self, calib: dict, force_mock: bool = False):
        self.calib = calib
        self.force_mock = force_mock
        self.mode = "mock"
        self.active_port = "MOCK (Giả lập)"
        self.ser = None
        self.lock = threading.Lock()
        self.voltage = 11.8
        self.cam_pan = 0
        self.cam_tilt = 0
        self.led_io4 = 0
        self.led_io5 = 0
        self.oled_lines = ["", "", "", ""]
        self.logs = []
        self._connect()

    def log(self, msg: str):
        stamp = datetime.now().strftime("%H:%M:%S")
        entry = f"[{stamp}] {msg}"
        with self.lock:
            self.logs.append(entry)
            if len(self.logs) > 80:
                self.logs = self.logs[-80:]

    def _connect(self):
        if self.force_mock:
            self.mode = "mock"
            self.active_port = "MOCK (Giả lập)"
            self.log("Khởi động ở chế độ GIẢ LẬP (--mock).")
            return

        try:
            import serial  # type: ignore
        except ImportError:
            self.mode = "mock"
            self.active_port = "MOCK (chưa cài pyserial)"
            self.log("Không tìm thấy pyserial — chạy ở chế độ GIẢ LẬP.")
            return

        ports_to_try = []
        preferred = self.calib.get("uart_port", "/dev/ttyTHS1")
        if preferred:
            ports_to_try.append(preferred)
        for fallback in ("/dev/ttyTHS1", "/dev/ttyTHS0"):
            if fallback not in ports_to_try:
                ports_to_try.append(fallback)

        baud = int(self.calib.get("baud_rate", 115200))
        for port in ports_to_try:
            if not os.path.exists(port):
                continue
            try:
                self.ser = serial.Serial(port, baud, timeout=0.2)
                self.mode = "real"
                self.active_port = f"{port} @ {baud}"
                self.log(f"Đã kết nối phần cứng ESP32 qua {self.active_port}.")
                self.apply_calibration(self.calib)
                threading.Thread(target=self._telemetry_loop, daemon=True).start()
                return
            except Exception as e:
                self.log(f"Không mở được {port}: {e}")

        self.mode = "mock"
        self.active_port = "MOCK (không tìm thấy cổng UART)"
        self.log("Không tìm thấy cổng UART Jetson — tự chuyển sang chế độ GIẢ LẬP.")

    def _telemetry_loop(self):
        """Read ESP32 T:1001 feedback packets in background to update battery voltage."""
        buf = bytearray()
        while self.ser is not None:
            try:
                waiting = self.ser.in_waiting
                chunk = self.ser.read(max(1, min(512, waiting)))
                if not chunk:
                    continue
                buf.extend(chunk)
                while b"\n" in buf:
                    idx = buf.find(b"\n")
                    line = bytes(buf[:idx]).strip()
                    del buf[: idx + 1]
                    if not line:
                        continue
                    try:
                        pkt = json.loads(line.decode("utf-8", errors="ignore"))
                        if isinstance(pkt, dict) and pkt.get("T") == 1001:
                            for k in ("v", "V", "vol", "voltage"):
                                if k in pkt:
                                    val = float(pkt[k])
                                    # Some firmware versions report voltage in centivolts (e.g. 1180)
                                    self.voltage = round(val / 100.0 if val > 50 else val, 2)
                                    break
                    except Exception:
                        pass
            except Exception:
                time.sleep(0.5)

    def send_json(self, data: dict, silent: bool = False):
        payload = json.dumps(data, separators=(",", ":"))
        with self.lock:
            if self.mode == "real" and self.ser is not None:
                try:
                    self.ser.write((payload + "\n").encode("utf-8"))
                except Exception as e:
                    self.logs.append(f"[{datetime.now().strftime('%H:%M:%S')}] Lỗi gửi UART: {e}")
        if not silent:
            self.log(f"{'UART' if self.mode == 'real' else 'MOCK'} -> {payload}")

    def apply_calibration(self, calib: dict):
        self.calib = calib
        self.send_json(
            {
                "T": 900,
                "main": int(calib["main_type"]),
                "module": int(calib["module_type"]),
            }
        )
        time.sleep(0.1)
        self.send_json(
            {
                "T": 138,
                "L": round(float(calib["l_rate"]), 3),
                "R": round(float(calib["r_rate"]), 3),
            }
        )

    def set_wheels(self, left_v: float, right_v: float, silent: bool = False):
        self.send_json(
            {"T": 1, "L": round(float(left_v), 3), "R": round(float(right_v), 3)},
            silent=silent,
        )

    def stop(self):
        self.set_wheels(0.0, 0.0, silent=False)

    def set_gimbal(self, pan: int, tilt: int, speed: int = 300, acc: int = 10):
        pan = max(-180, min(180, int(pan)))
        tilt = max(-30, min(90, int(tilt)))
        self.cam_pan = pan
        self.cam_tilt = tilt
        self.send_json(
            {"T": 133, "X": pan, "Y": tilt, "SPD": int(speed), "ACC": int(acc)}
        )

    def set_led(self, io4: int, io5: int):
        io4 = max(0, min(255, int(io4)))
        io5 = max(0, min(255, int(io5)))
        self.led_io4 = io4
        self.led_io5 = io5
        self.send_json({"T": 132, "IO4": io4, "IO5": io5})

    def set_oled(self, line_num: int, text: str):
        line_num = max(0, min(3, int(line_num)))
        text = str(text)[:32]
        self.oled_lines[line_num] = text
        self.send_json({"T": 3, "lineNum": line_num, "Text": text})

    def reset_oled(self):
        self.oled_lines = ["(Mặc định)", "", "", ""]
        self.send_json({"T": -3})


class ProgramRunner:
    """Executes Blockly JSON AST in a background thread with Heartbeat & live pose tracking."""

    def __init__(self, hw: RobotHardware):
        self.hw = hw
        self.stop_event = threading.Event()
        self.thread = None
        self.state_lock = threading.Lock()
        self.running = False
        self.current_block_id = None
        self.current_label = "Sẵn sàng"
        self.step_index = 0
        self.total_steps = 0
        self.sim_x = 0.0
        self.sim_y = 0.0
        self.sim_heading = 0.0  # 0 deg = facing up (+Y), +90 = right (+X)

    def _count_steps(self, nodes: list) -> int:
        total = 0
        for node in nodes:
            if node.get("type") == "repeat_times":
                count = max(0, min(50, int(node.get("count", 1))))
                total += count * self._count_steps(node.get("children", []))
            else:
                total += 1
        return total

    def start(self, program: list):
        self.stop()
        if not isinstance(program, list) or len(program) == 0:
            self.hw.log("Kịch bản trống — chưa có khối lệnh nào để chạy.")
            return False

        self.stop_event.clear()
        total = self._count_steps(program)
        with self.state_lock:
            self.running = True
            self.current_block_id = None
            self.current_label = "Đang khởi chạy..."
            self.step_index = 0
            self.total_steps = total
            self.sim_x = 0.0
            self.sim_y = 0.0
            self.sim_heading = 0.0

        self.thread = threading.Thread(
            target=self._run_worker, args=(program,), daemon=True
        )
        self.thread.start()
        return True

    def stop(self):
        self.stop_event.set()
        if self.thread is not None and self.thread.is_alive():
            self.thread.join(timeout=1.5)
        self.hw.stop()
        with self.state_lock:
            self.running = False
            self.current_block_id = None
            self.current_label = "Đã dừng"

    def _set_step(self, block_id, label: str, inc: bool = True):
        with self.state_lock:
            self.current_block_id = block_id
            self.current_label = label
            if inc:
                self.step_index += 1

    def _sleep_interruptible(self, seconds: float) -> bool:
        end_t = time.monotonic() + max(0.0, seconds)
        while time.monotonic() < end_t:
            if self.stop_event.is_set():
                return False
            time.sleep(min(0.05, max(0.0, end_t - time.monotonic())))
        return not self.stop_event.is_set()

    def _drive_with_heartbeat(
        self, left_v: float, right_v: float, duration: float, pose_cb=None
    ) -> bool:
        duration = max(0.0, float(duration))
        if duration == 0:
            return True
        start_t = time.monotonic()
        end_t = start_t + duration
        last_send = 0.0
        prev_t = start_t
        while True:
            now = time.monotonic()
            if self.stop_event.is_set():
                self.hw.stop()
                return False
            dt = now - prev_t
            prev_t = now
            if pose_cb and dt > 0:
                pose_cb(dt)
            if now >= end_t:
                break
            if now - last_send >= 0.16:
                self.hw.set_wheels(left_v, right_v, silent=(last_send > 0))
                last_send = now
            time.sleep(min(0.04, max(0.0, end_t - now)))
        self.hw.set_wheels(0.0, 0.0, silent=True)
        return True

    def _exec_list(self, nodes: list) -> bool:
        calib = self.hw.calib
        for node in nodes:
            if self.stop_event.is_set():
                return False
            ntype = node.get("type")
            bid = node.get("block_id")

            if ntype == "repeat_times":
                count = max(0, min(50, int(node.get("count", 1))))
                children = node.get("children", [])
                for i in range(count):
                    if self.stop_event.is_set():
                        return False
                    self.hw.log(f"Lặp lần {i + 1}/{count}")
                    if not self._exec_list(children):
                        return False

            elif ntype == "move_straight":
                dist = abs(float(node.get("distance_m", 0.5)))
                speed = max(0.1, min(1.0, abs(float(node.get("speed_mps", calib["default_speed"])))))
                direction = node.get("direction", "forward")
                sign = 1.0 if direction == "forward" else -1.0
                v = sign * speed
                duration = dist / speed
                label = f"{'Đi thẳng' if sign > 0 else 'Đi lùi'} {dist:.2f}m ({speed:.2f} m/s)"
                self._set_step(bid, label)
                self.hw.log(label)

                def _update_straight(dt, s=sign, spd=speed):
                    with self.state_lock:
                        rad = math.radians(self.sim_heading)
                        self.sim_x += s * spd * dt * math.sin(rad)
                        self.sim_y += s * spd * dt * math.cos(rad)

                if not self._drive_with_heartbeat(v, v, duration, _update_straight):
                    return False

            elif ntype == "turn_angle":
                angle = abs(float(node.get("angle_deg", 90)))
                direction = node.get("direction", "right")
                sign = 1.0 if direction == "right" else -1.0
                turn_speed = max(0.1, min(0.8, abs(float(node.get("speed_mps", calib["turn_speed"])))))
                sec_per_90 = float(calib["turn_sec_per_90"])
                # Scale turn time proportionally if user changed turn_speed relative to calibrated turn_speed
                cal_turn_spd = max(0.1, float(calib["turn_speed"]))
                duration = (angle / 90.0) * sec_per_90 * (cal_turn_spd / turn_speed)
                left_v = sign * turn_speed
                right_v = -left_v
                label = f"{'Rẽ phải' if sign > 0 else 'Rẽ trái'} {angle:.0f}°"
                self._set_step(bid, label)
                self.hw.log(label)
                deg_per_sec = (sign * angle / duration) if duration > 0 else 0.0

                def _update_turn(dt, dps=deg_per_sec):
                    with self.state_lock:
                        self.sim_heading = (self.sim_heading + dps * dt) % 360.0

                if not self._drive_with_heartbeat(left_v, right_v, duration, _update_turn):
                    return False

            elif ntype == "drive_wheels":
                lv = max(-1.0, min(1.0, float(node.get("left_v", 0.3))))
                rv = max(-1.0, min(1.0, float(node.get("right_v", 0.3))))
                dur = max(0.0, min(30.0, float(node.get("duration_s", 1.0))))
                label = f"Bánh L={lv:.2f}, R={rv:.2f} trong {dur:.1f}s"
                self._set_step(bid, label)
                self.hw.log(label)

                def _update_diff(dt, l_spd=lv, r_spd=rv):
                    with self.state_lock:
                        lin = (l_spd + r_spd) / 2.0
                        # Approximate wheel track 0.22m for preview visualization
                        ang_deg = math.degrees((l_spd - r_spd) / 0.22)
                        self.sim_heading = (self.sim_heading + ang_deg * dt) % 360.0
                        rad = math.radians(self.sim_heading)
                        self.sim_x += lin * dt * math.sin(rad)
                        self.sim_y += lin * dt * math.cos(rad)

                if not self._drive_with_heartbeat(lv, rv, dur, _update_diff):
                    return False

            elif ntype == "stop_robot":
                self._set_step(bid, "Dừng xe")
                self.hw.stop()

            elif ntype == "cam_angle":
                pan = int(node.get("pan", 0))
                tilt = int(node.get("tilt", 0))
                spd = int(node.get("speed", 300))
                acc = int(node.get("acc", 10))
                label = f"Xoay camera X={pan}°, Y={tilt}°"
                self._set_step(bid, label)
                self.hw.set_gimbal(pan, tilt, spd, acc)
                if not self._sleep_interruptible(0.6):
                    return False

            elif ntype == "cam_center":
                self._set_step(bid, "Đưa camera về giữa (0°, 0°)")
                self.hw.set_gimbal(0, 0, 300, 10)
                if not self._sleep_interruptible(0.6):
                    return False

            elif ntype == "led_ctrl":
                io4 = int(node.get("io4", 0))
                io5 = int(node.get("io5", 0))
                label = f"Đèn LED (Gầm={io4}, Cam={io5})"
                self._set_step(bid, label)
                self.hw.set_led(io4, io5)

            elif ntype == "oled_text":
                line_num = int(node.get("line_num", 0))
                text = str(node.get("text", ""))
                label = f"OLED dòng {line_num}: {text}"
                self._set_step(bid, label)
                self.hw.set_oled(line_num, text)

            elif ntype == "oled_default":
                self._set_step(bid, "OLED mặc định")
                self.hw.reset_oled()

            elif ntype == "wait_sec":
                sec = max(0.0, min(60.0, float(node.get("seconds", 1.0))))
                label = f"Đợi {sec:.1f} giây"
                self._set_step(bid, label)
                self.hw.log(label)
                if not self._sleep_interruptible(sec):
                    return False

        return True

    def _run_worker(self, program: list):
        try:
            self.hw.log("=== BẮT ĐẦU CHẠY KỊCH BẢN ===")
            ok = self._exec_list(program)
            with self.state_lock:
                self.running = False
                self.current_block_id = None
                self.current_label = "Hoàn tất kịch bản!" if ok else "Đã dừng khẩn cấp"
            self.hw.log("=== HOÀN TẤT ===" if ok else "=== ĐÃ DỪNG KHẨN CẤP ===")
        except Exception as e:
            self.hw.log(f"Lỗi khi thực thi: {e}")
            with self.state_lock:
                self.running = False
                self.current_block_id = None
                self.current_label = f"Lỗi: {e}"
        finally:
            self.hw.stop()

    def status(self) -> dict:
        with self.state_lock:
            st = {
                "running": self.running,
                "current_block_id": self.current_block_id,
                "current_label": self.current_label,
                "step_index": self.step_index,
                "total_steps": self.total_steps,
                "sim_pose": {
                    "x": round(self.sim_x, 3),
                    "y": round(self.sim_y, 3),
                    "heading": round(self.sim_heading, 1),
                },
            }
        with self.hw.lock:
            logs_copy = list(self.hw.logs[-30:])
        st.update(
            {
                "mode": self.hw.mode,
                "port": self.hw.active_port,
                "voltage": self.hw.voltage,
                "cam_pan": self.hw.cam_pan,
                "cam_tilt": self.hw.cam_tilt,
                "led_io4": self.hw.led_io4,
                "led_io5": self.hw.led_io5,
                "oled_lines": list(self.hw.oled_lines),
                "logs": logs_copy,
                "calib": dict(self.hw.calib),
            }
        )
        return st


class CameraStream:
    """Lazy MJPEG camera streamer using OpenCV when available."""

    def __init__(self):
        self.lock = threading.Lock()
        self.cap = None

    def available(self) -> bool:
        try:
            import cv2  # noqa: F401
            return True
        except ImportError:
            return False

    def _open_camera(self):
        import cv2  # type: ignore

        candidates = [0, 1, 2, -1]
        is_linux = sys.platform.startswith("linux")
        for idx in candidates:
            cap = (
                cv2.VideoCapture(idx, cv2.CAP_V4L2)
                if (is_linux and idx >= 0 and hasattr(cv2, "CAP_V4L2"))
                else cv2.VideoCapture(idx)
            )
            if cap is not None and cap.isOpened():
                cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
                cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
                ok, frame = cap.read()
                if ok and frame is not None:
                    return cap
                cap.release()
        return None

    def frames(self):
        import cv2  # type: ignore

        with self.lock:
            if self.cap is None or not self.cap.isOpened():
                self.cap = self._open_camera()
        if self.cap is None or not self.cap.isOpened():
            return
        try:
            while True:
                with self.lock:
                    if self.cap is None or not self.cap.isOpened():
                        break
                    ok, frame = self.cap.read()
                if not ok:
                    time.sleep(0.1)
                    continue
                ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 75])
                if not ok:
                    continue
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + buf.tobytes() + b"\r\n"
                )
                time.sleep(0.03)
        finally:
            self.release()

    def release(self):
        with self.lock:
            if self.cap is not None:
                try:
                    self.cap.release()
                except Exception:
                    pass
                self.cap = None


def safe_preset_name(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\-\u00C0-\u1EF9 ]+", "", str(name)).strip()
    cleaned = re.sub(r"\s+", "_", cleaned)
    return cleaned[:60] or "kich_ban"


def make_handler(hw: RobotHardware, runner: ProgramRunner, cam: CameraStream):
    class UGVHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):
            # Keep terminal quiet for frequent /api/status polling
            if "/api/status" not in (self.path or ""):
                sys.stderr.write(f"[HTTP] {self.address_string()} {format % args}\n")

        def _send_json(self, obj, code=HTTPStatus.OK):
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self):
            length = int(self.headers.get("Content-Length", 0))
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))

        def _serve_file(self, path: Path):
            if not path.exists() or not path.is_file():
                self.send_error(HTTPStatus.NOT_FOUND, "File not found")
                return
            ctype, _ = mimetypes.guess_type(str(path))
            if path.suffix == ".js":
                ctype = "application/javascript; charset=utf-8"
            elif path.suffix == ".css":
                ctype = "text/css; charset=utf-8"
            elif path.suffix == ".html":
                ctype = "text/html; charset=utf-8"
            elif path.suffix == ".svg":
                ctype = "image/svg+xml"
            body = path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", ctype or "application/octet-stream")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            parsed = urlparse(self.path)
            path = unquote(parsed.path)

            if path == "/" or path == "/index.html":
                return self._serve_file(TEMPLATES_DIR / "index.html")

            if path.startswith("/static/"):
                rel = path[len("/static/") :]
                target = (STATIC_DIR / rel).resolve()
                if not str(target).startswith(str(STATIC_DIR.resolve())):
                    self.send_error(HTTPStatus.FORBIDDEN)
                    return
                return self._serve_file(target)

            if path == "/api/status":
                st = runner.status()
                st["camera_lib"] = cam.available()
                return self._send_json(st)

            if path == "/api/calibrate":
                return self._send_json(hw.calib)

            if path == "/api/presets":
                items = []
                for f in sorted(PRESETS_DIR.glob("*.json")):
                    items.append(
                        {
                            "name": f.stem,
                            "updated": datetime.fromtimestamp(
                                f.stat().st_mtime
                            ).strftime("%Y-%m-%d %H:%M"),
                        }
                    )
                return self._send_json({"presets": items})

            if path.startswith("/api/presets/"):
                name = safe_preset_name(path[len("/api/presets/") :])
                target = PRESETS_DIR / f"{name}.json"
                if not target.exists():
                    return self._send_json({"error": "Không tìm thấy kịch bản"}, 404)
                return self._send_json(json.loads(target.read_text(encoding="utf-8")))

            if path == "/video_feed":
                if not cam.available():
                    return self._send_json(
                        {"error": "OpenCV chưa sẵn sàng trên máy này"}, 503
                    )
                self.send_response(HTTPStatus.OK)
                self.send_header(
                    "Content-Type", "multipart/x-mixed-replace; boundary=frame"
                )
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                try:
                    for chunk in cam.frames():
                        self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return

            self.send_error(HTTPStatus.NOT_FOUND)

        def do_POST(self):
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            try:
                data = self._read_json()
            except Exception as e:
                return self._send_json({"error": f"JSON không hợp lệ: {e}"}, 400)

            if path == "/api/run":
                program = data.get("program", [])
                ok = runner.start(program)
                return self._send_json({"ok": ok})

            if path == "/api/stop":
                runner.stop()
                return self._send_json({"ok": True})

            if path == "/api/calibrate":
                new_calib = save_calib(data)
                hw.apply_calibration(new_calib)
                hw.log(
                    f"Đã lưu hiệu chỉnh: L={new_calib['l_rate']}, R={new_calib['r_rate']}, 90°={new_calib['turn_sec_per_90']}s"
                )
                return self._send_json({"ok": True, "calib": new_calib})

            if path == "/api/manual":
                action = data.get("action")
                if action == "cam_center":
                    hw.set_gimbal(0, 0, 300, 10)
                elif action == "cam_angle":
                    hw.set_gimbal(data.get("pan", 0), data.get("tilt", 0), 300, 10)
                elif action == "led":
                    hw.set_led(data.get("io4", 0), data.get("io5", 0))
                elif action == "stop":
                    runner.stop()
                elif action == "drive":
                    hw.set_wheels(data.get("l", 0), data.get("r", 0), silent=True)
                return self._send_json({"ok": True})

            if path == "/api/presets":
                name = safe_preset_name(data.get("name", "kich_ban"))
                workspace = data.get("workspace")
                if workspace is None:
                    return self._send_json({"error": "Thiếu dữ liệu workspace"}, 400)
                target = PRESETS_DIR / f"{name}.json"
                target.write_text(
                    json.dumps(
                        {"name": name, "workspace": workspace},
                        indent=2,
                        ensure_ascii=False,
                    ),
                    encoding="utf-8",
                )
                hw.log(f"Đã lưu kịch bản '{name}'.")
                return self._send_json({"ok": True, "name": name})

            self.send_error(HTTPStatus.NOT_FOUND)

        def do_DELETE(self):
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            if path.startswith("/api/presets/"):
                name = safe_preset_name(path[len("/api/presets/") :])
                target = PRESETS_DIR / f"{name}.json"
                if target.exists():
                    target.unlink()
                    hw.log(f"Đã xóa kịch bản '{name}'.")
                return self._send_json({"ok": True})
            self.send_error(HTTPStatus.NOT_FOUND)

    return UGVHandler


def main():
    parser = argparse.ArgumentParser(description="UGV Rover Blockly Control Server")
    parser.add_argument("--host", default="0.0.0.0", help="Bind host (default 0.0.0.0)")
    parser.add_argument("--port", type=int, default=5050, help="HTTP port (default 5050)")
    parser.add_argument("--uart", default=None, help="Override UART port (e.g. /dev/ttyTHS1)")
    parser.add_argument("--mock", action="store_true", help="Force Mock simulation mode")
    args = parser.parse_args()

    calib = load_calib()
    if args.uart:
        calib["uart_port"] = args.uart

    hw = RobotHardware(calib, force_mock=args.mock)
    runner = ProgramRunner(hw)
    cam = CameraStream()

    handler_cls = make_handler(hw, runner, cam)
    server = ThreadingHTTPServer((args.host, args.port), handler_cls)

    print("====================================================")
    print(f" UGV Blockly Studio đang chạy tại: http://127.0.0.1:{args.port}")
    print(f" Chế độ phần cứng : {hw.mode.upper()} ({hw.active_port})")
    print(" Nhấn Ctrl + C để dừng server.")
    print("====================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nĐang dừng server và phanh xe...")
    finally:
        runner.stop()
        cam.release()
        server.server_close()


if __name__ == "__main__":
    main()
