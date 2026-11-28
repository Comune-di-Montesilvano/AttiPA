# Leggi vigenti da Normattiva (Akoma Ntoso → Markdown) per l'import nel backend.
# Unico servizio con uscita verso normattiva.it; nessuno stato, nessuna porta sull'host.
FROM python:3.15-slim@sha256:65a65fc7b30b06cb6df4930fd4650697cb23f4c2698ab81fc87e4b031bc36928
WORKDIR /svc
# PKG_REFRESH (data del giorno, da release.yml) invalida una volta al giorno il layer
# `apt-get upgrade`, altrimenti la cache registry congela le patch Debian.
ARG PKG_REFRESH=none
RUN apt-get update && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends tzdata \
    && rm -rf /var/lib/apt/lists/*
COPY services/normattiva-gateway/requirements.txt .
# Lock completo con hash (pip-compile); pip rimosso dopo l'install con le sue librerie vendored.
RUN pip install --no-cache-dir --require-hashes --no-deps -r requirements.txt \
    && (pip uninstall -y pip setuptools wheel || true)
COPY services/normattiva-gateway/app/ ./app/
RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin normattiva
ENV HOME=/tmp PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 TZ=Europe/Rome
USER 10001
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
