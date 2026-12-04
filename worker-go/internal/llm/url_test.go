package llm

import "testing"

// compose_base_url: forgiving about what people paste, strict about the result.
// The messages are shown in Settings, so they are pinned here as well as the
// accepted shapes — a ':'-carrying host must fail rather than silently lose a
// port someone embedded.
func TestComposeBaseURL(t *testing.T) {
	for _, tc := range []struct{ host, port, want string }{
		{"127.0.0.1", "11434", "http://127.0.0.1:11434"},
		{"ollama", " 11434 ", "http://ollama:11434"},                       // pasted whitespace
		{"https://ai.local", "8443", "https://ai.local:8443"},              // scheme kept
		{"HTTP://AI.local/", "80", "http://AI.local:80"},                   // scheme lowercased (host is not), slash trimmed
		{"http://host.example/path", "11434", "http://host.example:11434"}, // path dropped
	} {
		got, err := ComposeBaseURL(tc.host, tc.port)
		if err != nil || got != tc.want {
			t.Errorf("ComposeBaseURL(%q, %q) = %q, %v; want %q", tc.host, tc.port, got, err, tc.want)
		}
	}

	for _, tc := range []struct{ host, port, want string }{
		{"", "11434", "Host is required."},
		{"  ", "11434", "Host is required."},
		{"ftp://host", "21", "Unsupported scheme 'ftp://' — use http or https."},
		{"host:11434", "11434", "Enter the host without a port — use the Port field."},
		{"bad host!", "80", "'bad host!' is not a valid hostname or IP address."},
		{"-lead", "80", "'-lead' is not a valid hostname or IP address."},
		{"host", "", "Port must be a number."},
		{"host", "abc", "Port must be a number."},
		{"host", "0", "Port must be between 1 and 65535."},
		{"host", "70000", "Port must be between 1 and 65535."},
	} {
		got, err := ComposeBaseURL(tc.host, tc.port)
		if err == nil || err.Error() != tc.want {
			t.Errorf("ComposeBaseURL(%q, %q) error = %v (%q); want %q", tc.host, tc.port, err, got, tc.want)
		}
	}
}
