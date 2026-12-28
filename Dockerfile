FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY openlist-mcp-server-0.7.1.zip /tmp/upstream.zip
RUN echo "0723069c314b20cf1d2b193d08403d284c67b63034e6f95cdddc524504e2587e  /tmp/upstream.zip" | sha256sum -c - && \
    pip install --no-cache-dir "mcp==1.30.0" "uvicorn>=0.31,<1" /tmp/upstream.zip && pip check
COPY gateway.py verify.py ./
USER 65532:65532
CMD ["python", "gateway.py"]
