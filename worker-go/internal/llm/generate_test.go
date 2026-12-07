package llm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"
)

// recorder stands in for the database call_log sink create_app installs.
type recorder struct{ recs []CallRecord }

func (r *recorder) sink(rec CallRecord) { r.recs = append(r.recs, rec) }

// newClient wires a client to a stub endpoint and its recorder; retryBackoff is
// zeroed so the retry test never sleeps through Python's real 1s/3s waits.
func newClient(t *testing.T, h http.HandlerFunc) (*Client, string, *recorder) {
	t.Helper()
	rec := &recorder{}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	c := NewClient(5*time.Second, "http://env-default:9")
	c.Sink, c.retry = rec.sink, []time.Duration{0, 0}
	return c, srv.URL, rec
}

// reply writes one chat-completion body; message is choices[0].message.
func reply(w http.ResponseWriter, message map[string]any) {
	json.NewEncoder(w).Encode(map[string]any{"choices": []map[string]any{{"message": message}}})
}

// A JSON-mode call posts exactly what generate() sends and returns the parsed object.
func TestGenerateJSONReply(t *testing.T) {
	var got map[string]any
	c, url, rec := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&got)
		reply(w, map[string]any{"content": `{"score": 0.8}`})
	})
	text, obj, ok := c.Generate(context.Background(), "PROMPT", "test-model", true, url, "test")
	if !ok || text != `{"score": 0.8}` || obj["score"] != 0.8 {
		t.Fatalf("text=%q obj=%v ok=%v", text, obj, ok)
	}
	want := map[string]any{"model": "test-model", "stream": false, // every option generate() sends
		"messages": []any{map[string]any{"role": "user", "content": "PROMPT"}}, "response_format": map[string]any{"type": "json_object"}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("payload = %v, want %v", got, want)
	}
	if len(rec.recs) != 1 || !rec.recs[0].OK || rec.recs[0].StatusCode != 200 || c.LastError() != nil {
		t.Errorf("sink = %+v lastErr = %v", rec.recs, c.LastError())
	}
}

// Prose around the object is no failure: validateJSON recovers it.
func TestGenerateProseWrappedJSON(t *testing.T) {
	c, url, _ := newClient(t, func(w http.ResponseWriter, _ *http.Request) {
		reply(w, map[string]any{"content": "Sure! Here you go:\n{\"score\": 0.75}"})
	})
	if _, obj, ok := c.Generate(context.Background(), "P", "m", true, url, "test"); !ok || obj["score"] != 0.75 {
		t.Errorf("obj = %v, ok = %v", obj, ok)
	}
}

func TestGeneratePlainText(t *testing.T) {
	c, url, _ := newClient(t, func(w http.ResponseWriter, _ *http.Request) {
		reply(w, map[string]any{"content": "  hello\nworld \n"}) // .strip() on the content
	})
	if text, obj, ok := c.Generate(context.Background(), "P", "m", false, url, "test"); !ok || text != "hello\nworld" || obj != nil {
		t.Errorf("text = %q, obj = %v, ok = %v", text, obj, ok)
	}
}

// LM Studio rejects response_format with a 400 naming it: retry without it rather
// than report a failure we caused. One call record — the rejected attempt is not one.
func TestGenerateDropsResponseFormatOn400(t *testing.T) {
	var payloads []map[string]any
	c, url, rec := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		var p map[string]any
		json.NewDecoder(r.Body).Decode(&p)
		payloads = append(payloads, p)
		if _, wantsJSON := p["response_format"]; wantsJSON {
			w.WriteHeader(http.StatusBadRequest)
			w.Write([]byte(`{"error":"Unsupported response_format"}`))
			return
		}
		reply(w, map[string]any{"content": `{"score": 1}`})
	})
	_, obj, ok := c.Generate(context.Background(), "P", "m", true, url, "test")
	if !ok || obj["score"] != float64(1) || len(payloads) != 2 || payloads[1]["response_format"] != nil {
		t.Fatalf("obj=%v ok=%v payloads=%v", obj, ok, payloads)
	}
	if len(rec.recs) != 1 || c.LastError() != nil {
		t.Errorf("recs = %+v", rec.recs)
	}
}

// A model that spent its whole budget reasoning answered in `reasoning_content`
// (LM Studio) or `reasoning` (Ollama); whichever key is truthy feeds the fallback.
func TestGenerateReasoningOnly(t *testing.T) {
	for _, key := range []string{"reasoning_content", "reasoning"} {
		t.Run(key, func(t *testing.T) {
			c, url, _ := newClient(t, func(w http.ResponseWriter, _ *http.Request) {
				reply(w, map[string]any{"content": "", key: "deep thoughts"})
			})
			if text, _, ok := c.Generate(context.Background(), "P", "m", false, url, "test"); !ok || text != "deep thoughts" {
				t.Errorf("text = %q, ok = %v", text, ok)
			}
		})
	}
}

// raise_for_status: an HTTP error is recorded and returned at once — never retried.
func TestGenerate500NoRetry(t *testing.T) {
	attempts := 0
	c, url, rec := newClient(t, func(w http.ResponseWriter, _ *http.Request) {
		attempts++
		w.WriteHeader(http.StatusInternalServerError)
		w.Write([]byte("boom"))
	})
	if _, _, ok := c.Generate(context.Background(), "P", "m", false, url, "test"); ok || attempts != 1 {
		t.Fatalf("ok=%v attempts=%d", ok, attempts)
	}
	want := "HTTP 500 from the endpoint. Response: boom"
	if le := c.LastError(); le == nil || le.Message != want || le.Model != "m" || le.Endpoint != url {
		t.Errorf("lastErr = %+v", le)
	}
	if len(rec.recs) != 1 || rec.recs[0].OK || rec.recs[0].StatusCode != 500 || rec.recs[0].ResponsePreview != "boom" {
		t.Errorf("sink = %+v", rec.recs)
	}
}

// A refused connection is the retryable class: MAX_RETRIES attempts, then None.
// The empty baseURL here also exercises _base's env-default fallback.
func TestGenerateConnectionRefused(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close() // nothing listens on this port now: every attempt is refused
	rec := &recorder{}
	c := NewClient(time.Second, url)
	c.Sink, c.retry = rec.sink, []time.Duration{0, 0}
	if _, _, ok := c.Generate(context.Background(), "P", "m", false, "", "test"); ok {
		t.Fatal("ok = true against a dead endpoint")
	}
	want := "Could not reach the endpoint after 3 attempts."
	if le := c.LastError(); le == nil || le.Message != want {
		t.Errorf("lastErr = %+v, want %q", le, want)
	}
	if len(rec.recs) != 1 || rec.recs[0].OK || rec.recs[0].StatusCode != 0 || rec.recs[0].Err != want {
		t.Errorf("sink = %+v", rec.recs)
	}
}

// BaseURL is ollama_base: the Settings override composed, else env default.
func TestBaseURL(t *testing.T) {
	const env = "http://host.docker.internal:11434"
	for _, tc := range []struct{ host, port, want string }{
		{"ollama", "11434", "http://ollama:11434"}, // the override wins
		{"bad host!", "11434", env},                // set but unusable: warn and fall back
		{"ollama", "", env},                        // Python's not (host and port)
	} {
		vals := map[string]string{"ollama_host": tc.host, "ollama_port": tc.port}
		get := func(key, def string) (string, error) { return vals[key], nil }
		if got := BaseURL(context.Background(), get, env); got != tc.want {
			t.Errorf("host=%q port=%q: got %q, want %q", tc.host, tc.port, got, tc.want)
		}
	}
	failing := func(string, string) (string, error) { return "", http.ErrServerClosed } // a lookup failure reads as unset
	if got := BaseURL(context.Background(), failing, env); got != env {
		t.Errorf("failed lookup = %q, want env default", got)
	}
}
