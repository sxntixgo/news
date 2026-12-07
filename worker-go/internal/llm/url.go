package llm

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// hostRe is _HOST_RE: hostname or IPv4 literal. It deliberately excludes ':' so
// a host carrying its own port fails with a useful message instead of silently
// losing it — that check lives below to word the error properly.
var hostRe = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$`)

// ComposeBaseURL is ollama_client.compose_base_url: build an endpoint from the
// user-supplied host and port. Forgiving about the shapes people actually paste
// (a full URL, a trailing slash, extra whitespace), strict about the result.
// The error messages are shown in Settings, so they are part of the contract.
func ComposeBaseURL(host, port string) (string, error) {
	raw := strings.TrimSpace(host) // Python: (host or "").strip()
	if raw == "" {
		return "", errors.New("Host is required.")
	}

	scheme := "http"
	if i := strings.Index(raw, "://"); i >= 0 {
		scheme = strings.ToLower(raw[:i])
		raw = raw[i+3:]
		if scheme != "http" && scheme != "https" {
			return "", fmt.Errorf("Unsupported scheme '%s://' — use http or https.", scheme)
		}
	}

	raw = strings.TrimRight(raw, "/")
	if i := strings.Index(raw, "/"); i >= 0 {
		raw = raw[:i] // a path was pasted too; the endpoint never has one
	}
	if strings.Contains(raw, ":") {
		return "", errors.New("Enter the host without a port — use the Port field.")
	}
	if !hostRe.MatchString(raw) {
		return "", fmt.Errorf("'%s' is not a valid hostname or IP address.", raw)
	}

	portNum, err := strconv.Atoi(strings.TrimSpace(port)) // Python: int(str(port).strip())
	if err != nil {
		return "", errors.New("Port must be a number.")
	}
	if portNum < 1 || portNum > 65535 {
		return "", errors.New("Port must be between 1 and 65535.")
	}

	return fmt.Sprintf("%s://%s:%d", scheme, raw, portNum), nil
}
