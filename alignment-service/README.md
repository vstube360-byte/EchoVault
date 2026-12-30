# EchoVault Forced Alignment Worker (Demucs + stable-ts)

This optional Python microservice gives EchoVault **studio-grade vocal-separated forced lyric alignment**:

1. **Demucs (`htdemucs`)** separates the singing voice from drums, guitars, and synths.
2. **`stable-ts` (Whisper Forced Alignment)** aligns your exact lyric lines and individual words directly onto the isolated vocal stem.

Because PyTorch, Demucs, and Whisper require a Python runtime (and ideally a GPU for fast separation), this runs as a small separate service connected to EchoVault's `/api/lyrics/align` endpoint.

## Quick Deploy / Run

### Option A: Docker (local GPU machine, RunPod, Railway, Fly.io, Cloud Run GPU)
```bash
cd alignment-service
docker build -t echovault-align .
docker run -p 8000:8000 \
  -e WHISPER_MODEL=base \
  -e USE_DEMUCS=true \
  -e ALIGNMENT_SERVICE_TOKEN=your-secret-token \
  echovault-align
```

### Option B: Direct Python
```bash
cd alignment-service
pip install -r requirements.txt
export ALIGNMENT_SERVICE_TOKEN=your-secret-token
uvicorn main:app --host 0.0.0.0 --port 8000
```

## Connect to EchoVault

Set these environment variables in EchoVault's `.env` / hosting settings:
```env
ALIGNMENT_SERVICE_URL=https://your-alignment-worker-url
ALIGNMENT_SERVICE_TOKEN=your-secret-token
```

Once connected, open **Audio Sync Check** on any song and click **Vocal AI Align (Demucs + stable-ts)**.
