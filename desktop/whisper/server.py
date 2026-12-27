#!/usr/bin/env python3
"""
Local faster-whisper HTTP server for Kintsugi Workspace.
Binds strictly to 127.0.0.1, auto-configures Windows CUDA 12 DLL paths,
decodes 16kHz PCM WAV natively via Python wave+numpy (bypassing PyAV metadata_errors),
and supports fast live preview (?preview=1) alongside full beam-5 transcription.
"""
import argparse
import hmac
import io
import json
import os
import sys
import sysconfig
import tempfile
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse


def inject_windows_cuda_dlls():
    if os.name != "nt":
        return
    roots = set()
    for key in ("purelib", "platlib"):
        p = sysconfig.get_paths().get(key)
        if p:
            roots.add(p)
    for p in sys.path:
        if p and os.path.isdir(p):
            roots.add(p)
    subpaths = (
        os.path.join("nvidia", "cublas", "bin"),
        os.path.join("nvidia", "cudnn", "bin"),
        os.path.join("nvidia", "cuda_runtime", "bin"),
    )
    added = []
    for root in roots:
        for rel in subpaths:
            candidate = os.path.join(root, rel)
            if os.path.isdir(candidate) and candidate not in added:
                added.append(candidate)
                os.environ["PATH"] = candidate + os.pathsep + os.environ.get("PATH", "")
                if hasattr(os, "add_dll_directory"):
                    try:
                        os.add_dll_directory(candidate)
                    except OSError:
                        pass


inject_windows_cuda_dlls()

try:
    import numpy as np
    from faster_whisper import WhisperModel
except Exception as import_err:
    sys.stderr.write(f"faster-whisper import failed: {import_err}\n")
    sys.exit(2)


class ModelState:
    def __init__(self, model_name: str, device_pref: str):
        self.model_name = model_name
        self.device_pref = device_pref
        self.model = None
        self.active_device = ""
        self.compute_type = ""
        self.loading = False
        self.error = ""
        self.lock = threading.Lock()
        self.transcribe_lock = threading.Lock()

    def ensure_loaded(self):
        if self.model is not None:
            return self.model
        with self.lock:
            if self.model is not None:
                return self.model
            self.loading = True
            self.error = ""
            try:
                if self.device_pref == "cpu":
                    attempts = [("cpu", "int8")]
                elif self.device_pref == "cuda":
                    attempts = [("cuda", "float16"), ("cuda", "int8_float16")]
                else:
                    attempts = [("cuda", "float16"), ("cuda", "int8_float16"), ("cpu", "int8")]
                last_err = None
                for dev, ctype in attempts:
                    try:
                        m = WhisperModel(self.model_name, device=dev, compute_type=ctype)
                        self.model = m
                        self.active_device = dev
                        self.compute_type = ctype
                        return m
                    except Exception as exc:
                        last_err = exc
                        sys.stderr.write(f"[whisper] {dev}/{ctype} unavailable: {exc}\n")
                self.error = str(last_err or "Failed to load Whisper model")
                raise RuntimeError(self.error)
            finally:
                self.loading = False


def decode_wav_to_float32_16k(raw_bytes: bytes):
    """Decode standard PCM WAV directly via stdlib wave + numpy (zero PyAV / FFmpeg dependency)."""
    with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        framerate = wf.getframerate()
        nframes = wf.getnframes()
        if channels < 1 or channels > 8:
            raise ValueError(f"Unsupported WAV channels: {channels}")
        if framerate < 4000 or framerate > 192000:
            raise ValueError(f"Unsupported WAV sample rate: {framerate}")
        max_input_frames = framerate * 600
        frames = wf.readframes(min(nframes, max_input_frames))
    frame_bytes = sampwidth * channels
    usable = (len(frames) // frame_bytes) * frame_bytes
    if usable <= 0:
        return np.zeros(0, dtype=np.float32)
    frames = frames[:usable]
    if sampwidth == 2:
        audio = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 4:
        audio = np.frombuffer(frames, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth}")
    if channels > 1:
        audio = audio.reshape(-1, channels).mean(axis=1)
    if framerate != 16000 and len(audio) > 0:
        target_len = min(16000 * 600, max(1, int(round(len(audio) * 16000.0 / framerate))))
        x_old = np.linspace(0.0, 1.0, num=len(audio), endpoint=False)
        x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
        audio = np.interp(x_new, x_old, audio).astype(np.float32)
    return audio


def extension_for_mime(mime: str) -> str:
    m = (mime or "").lower()
    if "mp4" in m or "m4a" in m or "aac" in m:
        return ".m4a"
    if "ogg" in m:
        return ".ogg"
    if "wav" in m:
        return ".wav"
    if "mpeg" in m or "mp3" in m:
        return ".mp3"
    return ".webm"


def make_handler(state: ModelState, auth_token: str = ""):
    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            try:
                self.request.settimeout(30)
            except OSError:
                pass

        def log_message(self, fmt, *args):
            pass

        def is_authorized(self) -> bool:
            if not auth_token:
                return True
            got = self.headers.get("X-Whisper-Token", "")
            return bool(got) and hmac.compare_digest(got, auth_token)

        def send_json(self, code: int, payload: dict):
            raw = json.dumps(payload).encode("utf-8")
            try:
                self.send_response(code)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(raw)
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass

        def do_GET(self):
            parsed = urlparse(self.path)
            if parsed.path == "/health":
                self.send_json(200, {
                    "ok": True,
                    "app": "KintsugiWhisper",
                    "model": state.model_name,
                    "device": state.active_device or state.device_pref,
                    "computeType": state.compute_type,
                    "loaded": state.model is not None,
                    "loading": state.loading,
                    "error": state.error,
                })
                return
            self.send_json(404, {"ok": False, "error": "Not found"})

        def do_POST(self):
            parsed = urlparse(self.path)
            if not self.is_authorized():
                self.send_json(401, {"ok": False, "error": "Unauthorized"})
                return

            if parsed.path == "/shutdown":
                self.send_json(200, {"ok": True})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return

            if parsed.path == "/warmup":
                try:
                    state.ensure_loaded()
                    self.send_json(200, {
                        "ok": True,
                        "model": state.model_name,
                        "device": state.active_device,
                        "computeType": state.compute_type,
                    })
                except Exception as exc:
                    self.send_json(500, {"ok": False, "error": str(exc)})
                return

            if parsed.path != "/transcribe":
                self.send_json(404, {"ok": False, "error": "Not found"})
                return

            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or length > 20 * 1024 * 1024:
                self.send_json(400, {"ok": False, "error": "Audio payload empty or too large (max 20 MB)."})
                return

            audio_bytes = self.rfile.read(length)
            qs = parse_qs(parsed.query)
            prompt = (qs.get("prompt", [""])[0] or self.headers.get("X-Voice-Prompt", "")).strip()[:800]
            lang = (qs.get("language", [""])[0] or self.headers.get("X-Voice-Lang", "")).strip()
            is_preview = qs.get("preview", ["0"])[0] == "1" or self.headers.get("X-Voice-Preview", "") == "1"
            if lang and "-" in lang:
                lang = lang.split("-", 1)[0].lower()
            if lang == "auto":
                lang = ""
            mime = self.headers.get("Content-Type", "audio/wav")

            tmp_path = None
            t0 = time.perf_counter()
            try:
                is_wav = len(audio_bytes) >= 12 and audio_bytes[:4] == b"RIFF" and audio_bytes[8:12] == b"WAVE"
                if is_wav:
                    audio_input = decode_wav_to_float32_16k(audio_bytes)
                    if len(audio_input) < 1600:
                        self.send_json(200, {
                            "ok": True, "text": "", "language": lang or "",
                            "durationMs": 0, "device": state.active_device,
                            "computeType": state.compute_type, "model": state.model_name,
                            "preview": is_preview
                        })
                        return
                else:
                    suffix = extension_for_mime(mime)
                    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                        tmp.write(audio_bytes)
                        tmp_path = tmp.name
                    audio_input = tmp_path

                model = state.ensure_loaded()
                with state.transcribe_lock:
                    kwargs = {
                        "beam_size": 1 if is_preview else 5,
                        "best_of": 1 if is_preview else 5,
                        "vad_filter": True,
                        "vad_parameters": {"min_silence_duration_ms": 350},
                        "condition_on_previous_text": False,
                    }
                    if prompt:
                        kwargs["initial_prompt"] = prompt
                    if lang and len(lang) in (2, 3):
                        kwargs["language"] = lang
                    segments, info = model.transcribe(audio_input, **kwargs)
                    text = " ".join(seg.text.strip() for seg in segments if seg.text and seg.text.strip()).strip()

                elapsed_ms = int((time.perf_counter() - t0) * 1000)
                self.send_json(200, {
                    "ok": True,
                    "text": text,
                    "language": getattr(info, "language", lang or ""),
                    "durationMs": elapsed_ms,
                    "device": state.active_device,
                    "computeType": state.compute_type,
                    "model": state.model_name,
                    "preview": is_preview,
                })
            except Exception as exc:
                self.send_json(500, {"ok": False, "error": str(exc)})
            finally:
                if tmp_path:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass

    return Handler


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=4791)
    parser.add_argument("--model", default="large-v3-turbo")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    parser.add_argument("--preload", action="store_true")
    args = parser.parse_args()

    state = ModelState(args.model, args.device)
    if args.preload:
        threading.Thread(target=lambda: _safe_preload(state), daemon=True).start()

    auth_token = os.environ.get("KIN_WHISPER_TOKEN", "").strip()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(state, auth_token))
    server.daemon_threads = True
    sys.stdout.write(f"KintsugiWhisper listening on http://127.0.0.1:{args.port} (model={args.model})\n")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def _safe_preload(state: ModelState):
    try:
        state.ensure_loaded()
    except Exception as exc:
        sys.stderr.write(f"[whisper] preload failed: {exc}\n")


if __name__ == "__main__":
    main()
