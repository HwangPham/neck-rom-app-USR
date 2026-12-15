FROM node:22-alpine AS webbuild

WORKDIR /src
COPY neck-rom-app/web_client/package.json neck-rom-app/web_client/package-lock.json ./web_client/
RUN npm ci --prefix web_client
COPY neck-rom-app/web_client/ ./web_client/
COPY neck-rom-app/static/ ./static/
RUN npm --prefix web_client run build

FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
COPY neck-rom-app/requirements-web.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY neck-rom-app/ ./
COPY --from=webbuild /src/static/dist/ ./static/dist/
RUN python download_models.py

EXPOSE 7860
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:${PORT:-7860} --workers 1 --threads 4 --timeout 120 web_app:app"]
