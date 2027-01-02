package llm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

// lmStudio answers like LM Studio 0.4: the model list is a real answer (testdata), and load and
// unload change it. A model that is asked for while not loaded gets 8,192 tokens, as there.
type lmStudio struct {
	mu     sync.Mutex
	models []map[string]any
	calls  []string // "load {…}", "unload {…}", "chat <context>", "list"
	fail   string   // path that answers 500
}

const qwen = "qwen4-35b-a3b" // in testdata: on disk, not loaded; gemma-4-12b is loaded under its own name

func newLMStudio(t *testing.T) (*lmStudio, *Client, string) {
	t.Helper()
	raw, err := os.ReadFile("testdata/lmstudio_models.json")
	if err != nil {
		t.Fatal(err)
	}
	var list struct{ Models []map[string]any }
	if err := json.Unmarshal(raw, &list); err != nil {
		t.Fatal(err)
	}
	s := &lmStudio{models: list.Models}
	srv := httptest.NewServer(s)
	t.Cleanup(srv.Close)
	c := NewClient(5*time.Second, srv.URL)
	c.retry = []time.Duration{0, 0}
	return s, c, srv.URL
}

func (s *lmStudio) model(key string) map[string]any {
	for _, m := range s.models {
		if m["key"] == key {
			return m
		}
	}
	return nil
}

func (s *lmStudio) setLoaded(key, id string, context any) {
	s.model(key)["loaded_instances"] = []any{map[string]any{"id": id, "config": map[string]any{"context_length": context}}}
}

func (s *lmStudio) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if r.URL.Path == s.fail {
		http.Error(w, `{"error":{"message":"out of memory"}}`, http.StatusInternalServerError)
		return
	}
	var body map[string]any
	json.NewDecoder(r.Body).Decode(&body)
	sent, _ := json.Marshal(body)
	if r.Method == http.MethodPost && r.Header.Get("Content-Type") != "application/json" {
		http.Error(w, "unsupported media type", http.StatusUnsupportedMediaType)
		return
	}
	switch r.URL.Path {
	case "/api/v1/models":
		s.calls = append(s.calls, "list")
		json.NewEncoder(w).Encode(map[string]any{"models": s.models})
	case "/api/v1/models/load":
		s.calls = append(s.calls, "load "+string(sent))
		s.setLoaded(body["model"].(string), body["model"].(string), body["context_length"])
		w.Write([]byte(`{"type":"llm","status":"loaded"}`))
	case "/api/v1/models/unload":
		s.calls = append(s.calls, "unload "+string(sent))
		s.model(body["instance_id"].(string))["loaded_instances"] = []any{}
		w.Write([]byte(`{}`))
	case "/v1/chat/completions":
		s.calls = append(s.calls, "chat")
		reply(w, map[string]any{"content": "hi"})
	default:
		http.NotFound(w, r)
	}
}

const loadQwen = `load {"context_length":262144,"model":"qwen4-35b-a3b","parallel":3}`

func TestEnsureContext(t *testing.T) {
	for _, tc := range []struct {
		name, model string
		setup       func(*lmStudio)
		want        []string
	}{
		{"not loaded: loaded with a large context", qwen, func(*lmStudio) {}, []string{"list", loadQwen, "chat"}},
		{"auto-loaded with 8192: loaded again", qwen, func(s *lmStudio) { s.setLoaded(qwen, qwen, 8192) },
			[]string{"list", `unload {"instance_id":"qwen4-35b-a3b"}`, loadQwen, "chat"}},
		{"enough context: left alone", qwen, func(s *lmStudio) { s.setLoaded(qwen, qwen, 131072) }, []string{"list", "chat"}},
		{"loaded under another name: used by that name", "gemma-4-12b", func(*lmStudio) {}, []string{"list", "chat"}},
		{"another name and a small context: left alone", "gemma-4-12b", func(s *lmStudio) { s.setLoaded("gemma-4-12b-it-qat", "gemma-4-12b", 8192) }, []string{"list", "chat"}},
		{"a model that holds less: loaded with all it has", qwen, func(s *lmStudio) { s.model(qwen)["max_context_length"] = 16384 },
			[]string{"list", `load {"context_length":16384,"model":"qwen4-35b-a3b","parallel":3}`, "chat"}},
		{"already at its small maximum: left alone", qwen, func(s *lmStudio) { s.model(qwen)["max_context_length"] = 8192; s.setLoaded(qwen, qwen, 8192) }, []string{"list", "chat"}},
		{"unknown model: the chat reports it", "nope", func(*lmStudio) {}, []string{"list", "chat"}},
		{"the list fails: the chat goes ahead", qwen, func(s *lmStudio) { s.fail = "/api/v1/models" }, []string{"chat"}},
		{"the load fails: the chat goes ahead", qwen, func(s *lmStudio) { s.fail = "/api/v1/models/load" }, []string{"list", "chat"}},
		{"the unload fails: no second copy", qwen, func(s *lmStudio) { s.setLoaded(qwen, qwen, 8192); s.fail = "/api/v1/models/unload" }, []string{"list", "chat"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, c, _ := newLMStudio(t)
			tc.setup(s)
			if text, _, ok := c.Generate(context.Background(), "P", tc.model, false, "", "test"); !ok || text != "hi" {
				t.Fatalf("text=%q ok=%v", text, ok)
			}
			if !reflect.DeepEqual(s.calls, tc.want) {
				t.Errorf("calls:\n got %q\nwant %q", s.calls, tc.want)
			}
		})
	}
}

// One check per Client (one per run), also when calls overlap: nobody chats before the load is done.
func TestEnsureContextOncePerClient(t *testing.T) {
	s, c, url := newLMStudio(t)
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() { c.Generate(context.Background(), "P", qwen, false, url, "test") })
	}
	wg.Wait()
	if got := strings.Join(s.calls, "|"); got != "list|"+loadQwen+"|chat|chat|chat|chat" {
		t.Errorf("calls = %s", got)
	}
}

// Servers whose answer is no model list (an Ollama page, a dead host, a bad address).
func TestModelAPIErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/short" {
			w.Header().Set("Content-Length", "100") // the connection ends before the body does
			return
		}
		w.Write([]byte("Ollama is running"))
	}))
	defer srv.Close()
	c := NewClient(time.Second, srv.URL)
	for _, url := range []string{srv.URL, srv.URL + "/short", "http://127.0.0.1:1", "http://bad host"} {
		if err := c.modelAPI(context.Background(), time.Second, http.MethodGet, url, nil, &struct{}{}); err == nil {
			t.Errorf("%s: no error", url)
		}
	}
}
