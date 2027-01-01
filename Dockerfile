# The whole site in one image: Django serves the API and the built interface on $PORT (8000).
FROM node:24-slim AS interface
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend ./
RUN npm run build

FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 FRONTEND_DIST=/app/interface
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend ./
COPY --from=interface /app/dist /app/interface
# Compiled once here and not at every start, which a sleeping server makes often.
RUN python -m compileall -q .
# The values only let Django start here; none of them stays in the image.
RUN SECRET_KEY=build FIELD_ENCRYPTION_KEYS=build python manage.py collectstatic --noinput
RUN useradd --system folio
USER folio
EXPOSE 8000
CMD ["sh", "docker-entry.sh"]
