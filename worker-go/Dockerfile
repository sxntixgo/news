# The news worker in Go: a static binary on distroless (no shell, non-root).
# Migrations stay with the Python web service (alembic on boot): start this after `news` is healthy.
# Same command line as `python -m app.worker`: no flags runs the scheduler, --once one cycle.
FROM golang:1.27 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /news-worker ./cmd/news-worker

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /news-worker /news-worker
USER nonroot
ENTRYPOINT ["/news-worker"]
