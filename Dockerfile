############################
# Stage 1 - Build Frontend
############################
FROM node:22-alpine AS frontend

WORKDIR /build

COPY . .

WORKDIR /build/LocalDrop-dev

COPY LocalDrop-dev/package*.json ./
RUN npm install

COPY . /build

RUN npm run build


############################
# Stage 2 - Python
############################
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update && \
    apt-get install -y gcc && \
    rm -rf /var/lib/apt/lists/*

COPY requirements.txt .

RUN pip install --no-cache-dir -r requirements.txt \
    && pip install gunicorn

COPY . .

# Copy generated frontend
COPY --from=frontend /build/static ./static

# Persistent storage
RUN mkdir -p \
    /srv/LocalDrop/uploads \
    /srv/LocalDrop/logs

ENV LOCALDROP_PORT=5000
ENV LOCALDROP_PASSWORD=""
ENV LOCALDROP_MAX_MB=500

EXPOSE 5000

CMD ["/bin/sh", "-c", "mkdir -p /srv/LocalDrop/uploads /srv/LocalDrop/logs && exec gunicorn --bind 0.0.0.0:5000 --timeout 1800 --keep-alive 10 --access-logfile /srv/LocalDrop/logs/access.log --error-logfile /srv/LocalDrop/logs/error.log -c gunicorn_conf.py wsgi:app"]