package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"
)

// maxRetries/_RETRY_BACKOFF: only connect errors and timeouts retry, sleeping 1s then 3s between attempts.
const maxRetries = 3

// CallError is the last_error record (message, model, endpoint): why the last call failed.
type CallError struct{ Message, Model, Endpoint string }

// CallRecord carries every field _emit hands its sink; Python's Nones become zero
// values (StatusCode 0, ResponsePreview "", Action ""), stored as NULL by the call log.
type CallRecord struct {
	Model, Endpoint                      string
	OK                                   bool
	StatusCode                           int
	DurationMS                           int64
	Action                               string
	RequestPreview, ResponsePreview, Err string
}

type CallSink func(CallRecord) // set_call_sink's slot: one record per finished call, ok or not

// Client calls /v1/chat/completions on an OpenAI-compatible server; use NewClient.
type Client struct {
	http         *http.Client
	baseURL      string // env fallback endpoint: config's OLLAMA_HOST
	Sink         CallSink
	retry        []time.Duration // test seam for the _RETRY_BACKOFF waits
	mu           sync.Mutex      // guards the two fields below: one Client is shared across goroutines
	lastErr      *CallError
	jsonRejected map[string]bool // targets that 400'd on response_format: never send it to them again

	loadMu         sync.Mutex      // one model check or load at a time; guards contextChecked
	contextChecked map[string]bool // endpoint and model pairs ensureContext has looked at
}

// NewClient sets the timeout per call (OLLAMA_TIMEOUT) and default endpoint. The
// http.Client follows redirects like follow_redirects=True: without it a proxy
// upgrading HTTP to HTTPS 308s every call in silence.
func NewClient(timeout time.Duration, baseURL string) *Client {
	return &Client{http: &http.Client{Timeout: timeout}, baseURL: strings.TrimRight(baseURL, "/"), retry: []time.Duration{time.Second, 3 * time.Second}, jsonRejected: map[string]bool{}, contextChecked: map[string]bool{}} // _RETRY_BACKOFF sans the never-slept 7s
}

func (c *Client) LastError() *CallError { // last_error: why the last call failed; nil once a reply arrived
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.lastErr
}

func (c *Client) setLastErr(e *CallError) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.lastErr = e
}

// acceptsJSONMode: has target never rejected response_format? LM Studio answers it
// with a 400 on every call, so once one has, Generate stops paying for the rejection.
func (c *Client) acceptsJSONMode(target string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return !c.jsonRejected[target]
}

// rejectJSONMode remembers that target refused JSON mode; true is the first time for
// it, which earns one Info log — later rejections (a racing twin) are Debug.
func (c *Client) rejectJSONMode(target string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	first := !c.jsonRejected[target]
	c.jsonRejected[target] = true
	return first
}

// Generate posts prompt to model and returns text — parsed through validateJSON as
// an object too when expectJSON. ok=false is Python's None: skip, log, continue.
func (c *Client) Generate(ctx context.Context, prompt, model string, expectJSON bool, baseURL, action string) (string, map[string]any, bool) {
	if baseURL == "" { // _base: an explicit URL beats the env default, no trailing slash matters
		baseURL = c.baseURL
	}
	target := strings.TrimRight(baseURL, "/")
	payload := map[string]any{"model": model, "stream": false, // every option generate() sends
		"messages": []map[string]string{{"role": "user", "content": prompt}}}
	if expectJSON && c.acceptsJSONMode(target) { // JSON mode; a remembered 400 (LM Studio) never sends it again
		payload["response_format"] = map[string]string{"type": "json_object"}
	}
	c.ensureContext(ctx, target, model)
	started := time.Now()
	for attempt := 0; attempt < maxRetries; { // the JSON-mode retry below is free: only network failures count here
		status, body, err := c.post(ctx, target, payload)
		if err != nil { // ConnectError/TimeoutException: the only retryable failures.
			attempt++
			slog.Warn("llm attempt failed", "attempt", attempt, "of", maxRetries, "err", err)
			if attempt < maxRetries {
				time.Sleep(c.retry[attempt-1])
			}
			continue
		}
		if status >= 400 { // raise_for_status's HTTPStatusError.
			reason := strings.TrimSpace(clip(string(body), 300))
			if _, sendingJSON := payload["response_format"]; status == 400 && sendingJSON && strings.Contains(reason, "response_format") {
				if c.rejectJSONMode(target) { // a server without JSON mode (LM Studio): say it once per target
					slog.Info("server rejected JSON mode; retrying without it")
				} else {
					slog.Debug("server rejected JSON mode; retrying without it")
				}
				delete(payload, "response_format") // retrying without it is not our failure, and costs no attempt
				continue
			}
			hint := fmt.Sprintf("HTTP %d from the endpoint. Response: %s", status, reason)
			if status == 404 { // what Ollama says when the model was never pulled
				hint = fmt.Sprintf("Model '%s' is not installed on this server. Ollama replied: %s", model, reason)
			}
			return c.record(action, model, target, prompt, reason, status, started, false, hint)
		}
		var parsed map[string]any // the catch-all except: no JSON in the reply at all
		if err := json.Unmarshal(body, &parsed); err != nil {
			return c.record(action, model, target, prompt, "", 0, started, false, fmt.Sprintf("JSONDecodeError: %v", err))
		}
		msg := map[string]any{} // body.get("choices") or [{}]; choices[0].get("message") or {} — nil maps read fine in Go
		if cs, _ := parsed["choices"].([]any); len(cs) > 0 {
			if ch0, _ := cs[0].(map[string]any); ch0 != nil {
				msg, _ = ch0["message"].(map[string]any)
			}
		}
		content, _ := msg["content"].(string) // thinking models answer separately: LM Studio's key, then Ollama's
		thinking, isStr := msg["reasoning_content"].(string)
		if !isStr || thinking == "" { // Python's `or` chain: truthiness checked before the strip
			thinking, _ = msg["reasoning"].(string)
		}
		text, fromThinking := strings.TrimSpace(content), false
		if thinking = strings.TrimSpace(thinking); text == "" && thinking != "" { // answered only in `thinking`
			slog.Info("llm model answered only in thinking", "model", model, "chars", len(thinking))
			text, fromThinking = thinking, true // whole budget went to reasoning; the answer, if any, is in it
		}
		c.setLastErr(nil) // clear_last_error: a reply arrived whatever it says
		if !expectJSON {
			c.record(action, model, target, prompt, preview(text), status, started, true, "")
			return text, nil, true
		}
		obj := validateJSON(text)
		if obj == nil {
			return c.record(action, model, target, prompt, preview(text), status, started, false, badJSONWhy(model, text, fromThinking))
		}
		c.record(action, model, target, prompt, preview(text), status, started, true, "")
		return text, obj, true
	}
	return c.record(action, model, target, prompt, "", 0, started, false, fmt.Sprintf("Could not reach the endpoint after %d attempts.", maxRetries))
}

// badJSONWhy is generate()'s three-part reason for an unusable expected-JSON reply.
func badJSONWhy(model, text string, fromThinking bool) string {
	switch {
	case text == "": // reasoning ate the budget: Python's exact advice to switch models
		return fmt.Sprintf("Model '%s' returned an empty response. Reasoning models can spend their whole output budget thinking; try a non-reasoning model for this job.", model)
	case fromThinking:
		return fmt.Sprintf("Model '%s' produced only reasoning and no answer. Try a non-reasoning model for this job. It said: %s", model, clip(text, 200))
	default:
		return "Model returned text that is not valid JSON: " + clip(text, 200)
	}
}

// record is the _record + _emit pair: a failure stores last_error (Python's log.error
// too); success only reaches the sink. Call sites pass exactly what Python hands as
// response_preview — previewed reply, raw HTTP body, or "". Returns None's triple.
func (c *Client) record(action, model, target, prompt, respPreview string, status int, started time.Time, ok bool, errMsg string) (string, map[string]any, bool) {
	if !ok {
		c.setLastErr(&CallError{errMsg, model, target})
		slog.Error("Ollama call failed", "model", model, "endpoint", target, "err", errMsg)
	}
	if c.Sink != nil { // Python wraps the sink in try/except; a Go sink must not panic.
		c.Sink(CallRecord{Action: action, Model: model, Endpoint: target, OK: ok, StatusCode: status, DurationMS: time.Since(started).Milliseconds(), RequestPreview: preview(prompt), ResponsePreview: respPreview, Err: errMsg})
	}
	return "", nil, false
}

// post makes one attempt; a non-nil error is the retryable class (connect or timeout).
func (c *Client) post(ctx context.Context, target string, payload map[string]any) (int, []byte, error) {
	reqBody, _ := json.Marshal(payload) // cannot fail on this shape; httpx builds it inline too
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target+"/v1/chat/completions", bytes.NewReader(reqBody))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json") // what httpx's json= sends
	resp, err := c.http.Do(req)                        // connect error / timeout land here as err
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body) // a mid-body read error retries; Python's would not
	return resp.StatusCode, body, err
}

// clip is Python's [:n]: characters, not bytes.
func clip(s string, n int) string {
	r := []rune(s)
	return string(r[:min(len(r), n)])
}
