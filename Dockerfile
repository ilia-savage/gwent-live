FROM node:22.23.4-bookworm-slim AS node
FROM python:3.12-slim-bookworm AS app
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN node --version && useradd --create-home gwent && mkdir /state && chown gwent:gwent /state
WORKDIR /app
COPY requirements.txt requirements-gpu.txt ./
ARG GPU=0
RUN pip install --no-cache-dir -r requirements.txt && \
    if [ "$GPU" = "1" ]; then pip install --no-cache-dir -r requirements-gpu.txt; fi
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 GWENT_HOST=0.0.0.0 GWENT_PORT=4176 GWENT_THREADS=2 GWENT_STATE_DB=/state/game.sqlite3
ENV CUPY_CACHE_DIR=/tmp/cupy CUDA_PATH=/usr/local/lib/python3.12/site-packages/nvidia/cuda_runtime
ENV LD_LIBRARY_PATH=/usr/local/lib/python3.12/site-packages/nvidia/cublas/lib:/usr/local/lib/python3.12/site-packages/nvidia/cuda_runtime/lib:/usr/local/lib/python3.12/site-packages/nvidia/cuda_nvrtc/lib:/usr/local/lib/python3.12/site-packages/nvidia/curand/lib
COPY LICENSE vision_server.py ./
COPY backend/ ./backend/
COPY game/ ./game/
COPY web/ ./web/
COPY data/ ./data/
USER gwent
EXPOSE 4176
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:4176/api/health',timeout=3)" || exit 1
CMD ["python", "vision_server.py"]
