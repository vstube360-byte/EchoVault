import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import List, Optional

import stable_whisper
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile

app = FastAPI(title="EchoVault Forced Alignment Service (Demucs + stable-ts)")

WHISPER_MODEL_NAME = os.getenv("WHISPER_MODEL", "base")
DEMUCS_MODEL_NAME = os.getenv("DEMUCS_MODEL", "htdemucs")
USE_DEMUCS = os.getenv("USE_DEMUCS", "true").lower() in {"1", "true", "yes"}
SERVICE_TOKEN = os.getenv("ALIGNMENT_SERVICE_TOKEN", "").strip()

_model = None


def get_model():
    global _model
    if _model is None:
        _model = stable_whisper.load_model(WHISPER_MODEL_NAME)
    return _model


def separate_vocals(input_path: Path, out_dir: Path) -> Path:
    cmd = [
        "demucs",
        "--two-stems=vocals",
        "-n",
        DEMUCS_MODEL_NAME,
        "-o",
        str(out_dir),
        str(input_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"Demucs failed: {proc.stderr[-400:]}")
    vocals = out_dir / DEMUCS_MODEL_NAME / input_path.stem / "vocals.wav"
    if not vocals.exists():
        matches = list(out_dir.rglob("vocals.wav"))
        if not matches:
            raise RuntimeError("Demucs finished but vocals.wav was not found.")
        return matches[0]
    return vocals


def verify_auth(authorization: Optional[str]):
    if not SERVICE_TOKEN:
        return
    expected = f"Bearer {SERVICE_TOKEN}"
    if not authorization or authorization.strip() != expected:
        raise HTTPException(status_code=401, detail="Unauthorized alignment request.")


@app.get("/health")
def health():
    return {
        "ok": True,
        "engine": f"Demucs ({DEMUCS_MODEL_NAME}) + stable-ts ({WHISPER_MODEL_NAME})"
        if USE_DEMUCS
        else f"stable-ts ({WHISPER_MODEL_NAME})",
        "useDemucs": USE_DEMUCS,
    }


@app.post("/align")
async def align_lyrics(
    audio: UploadFile = File(...),
    lines_json: str = Form(...),
    language: Optional[str] = Form(None),
    authorization: Optional[str] = Header(None),
):
    verify_auth(authorization)

    try:
        raw_lines = json.loads(lines_json)
        if not isinstance(raw_lines, list) or len(raw_lines) == 0:
            raise ValueError("lines_json must be a non-empty JSON array.")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid lines_json: {exc}")

    parsed_lines = []
    for idx, item in enumerate(raw_lines):
        if not isinstance(item, dict):
            continue
        text = str(item.get("text", "")).strip()
        if not text:
            continue
        line_id = str(item.get("id", f"ln_{idx}")).strip() or f"ln_{idx}"
        parsed_lines.append({"id": line_id, "text": text})

    if not parsed_lines:
        raise HTTPException(status_code=400, detail="No non-empty lyric lines provided.")

    suffix = Path(audio.filename or "track.mp3").suffix or ".mp3"
    with tempfile.TemporaryDirectory(prefix="echovault_align_") as tmp:
        tmp_path = Path(tmp)
        audio_path = tmp_path / f"input{suffix}"
        with audio_path.open("wb") as f:
            shutil.copyfileobj(audio.file, f)

        vocal_separated = False
        align_audio_path = audio_path
        if USE_DEMUCS:
            demucs_out = tmp_path / "demucs"
            demucs_out.mkdir(parents=True, exist_ok=True)
            align_audio_path = separate_vocals(audio_path, demucs_out)
            vocal_separated = True

        full_text = "\n".join(item["text"] for item in parsed_lines)
        model = get_model()
        result = model.align(
            str(align_audio_path),
            full_text,
            language=language or None,
            original_split=True,
        )

        # Collect aligned word stream and map back sequentially onto the exact input lines
        all_words = []
        for seg in result.segments:
            for w in seg.words:
                wt = (w.word or "").strip()
                if not wt:
                    continue
                ws = float(w.start)
                we = float(max(ws + 0.04, w.end))
                all_words.append({"text": wt, "startTime": ws, "endTime": we})

        aligned_lines = []
        cursor = 0
        for item in parsed_lines:
            token_count = max(1, len(item["text"].split()))
            slice_words = all_words[cursor : cursor + token_count]
            cursor += token_count
            if not slice_words:
                continue
            aligned_lines.append(
                {
                    "id": item["id"],
                    "text": item["text"],
                    "startTime": round(slice_words[0]["startTime"], 3),
                    "endTime": round(max(slice_words[0]["startTime"] + 0.15, slice_words[-1]["endTime"]), 3),
                    "words": [
                        {
                            "text": w["text"],
                            "startTime": round(w["startTime"], 3),
                            "endTime": round(w["endTime"], 3),
                        }
                        for w in slice_words
                    ],
                }
            )

        if not aligned_lines:
            raise HTTPException(status_code=500, detail="Forced alignment returned no timestamps.")

        duration_sec = float(result.segments[-1].end) if result.segments else None
        return {
            "engine": f"Demucs ({DEMUCS_MODEL_NAME}) + stable-ts ({WHISPER_MODEL_NAME})"
            if vocal_separated
            else f"stable-ts ({WHISPER_MODEL_NAME})",
            "vocalSeparated": vocal_separated,
            "durationSec": duration_sec,
            "lines": aligned_lines,
        }
