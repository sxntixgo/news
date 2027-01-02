package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"time"
)

// LM Studio loads a model on its first request with a context of 8,192 tokens, whatever the
// model can hold, so a long article or transcript overflows. ensureContext loads the model
// properly first. Any other server (Ollama) has no such API and is left alone.
const (
	minContext  = 32768  // a loaded model with this much is used as it is
	loadContext = 262144 // asked for when loading, or the model's own maximum if smaller
	// loadSlots: requests served at once. Context and slots are what research-app asks for, so two
	// apps sharing a server don't reload the same model back and forth.
	loadSlots = 3

	maxModelsBody = 4 << 20
)

// Variables so the tests need not wait.
var (
	modelsTimeout = 15 * time.Second
	loadTimeout   = 5 * time.Minute // LM Studio answers once the model is in memory
)

// lmModel is the part of LM Studio's GET /api/v1/models entry we need.
type lmModel struct {
	Key        string `json:"key"`
	MaxContext int    `json:"max_context_length"`
	Instances  []struct {
		ID     string `json:"id"`
		Config struct {
			ContextLength int `json:"context_length"`
		} `json:"config"`
	} `json:"loaded_instances"`
}

// ensureContext makes sure LM Studio at target has model loaded with a usable context, once per
// Client (the scheduler makes one per run). It never fails the call: whatever goes wrong is
// logged, and the request that follows reports its own error.
func (c *Client) ensureContext(ctx context.Context, target, model string) {
	c.loadMu.Lock() // held during the load: a second caller waits for it instead of loading again
	defer c.loadMu.Unlock()
	key := target + "\n" + model
	if c.contextChecked[key] {
		return
	}
	c.contextChecked[key] = true

	var list struct {
		Models []lmModel `json:"models"`
	}
	if err := c.modelAPI(ctx, modelsTimeout, http.MethodGet, target+"/api/v1/models", nil, &list); err != nil {
		slog.Debug("no LM Studio model list; the context is not checked", "err", err)
		return
	}
	for _, m := range list.Models {
		for _, in := range m.Instances {
			if in.ID != model {
				continue
			}
			if in.Config.ContextLength >= minContext {
				return
			}
			if m.Key != model { // loaded under a name of its own, which the load API can't give back
				slog.Warn("model is loaded with a small context", "model", model, "context", in.Config.ContextLength)
				return
			}
			if in.Config.ContextLength >= m.MaxContext && m.MaxContext > 0 {
				return // the model holds no more
			}
			if err := c.modelAPI(ctx, modelsTimeout, http.MethodPost, target+"/api/v1/models/unload", map[string]any{"instance_id": in.ID}, nil); err != nil {
				slog.Warn("could not unload the model to raise its context", "model", model, "err", err)
				return // loading now would put a second copy in memory
			}
		}
	}
	for _, m := range list.Models {
		if m.Key != model {
			continue
		}
		size := loadContext
		if m.MaxContext > 0 {
			size = min(size, m.MaxContext)
		}
		if err := c.modelAPI(ctx, loadTimeout, http.MethodPost, target+"/api/v1/models/load", map[string]any{"model": model, "context_length": size, "parallel": loadSlots}, nil); err != nil {
			slog.Warn("could not load the model with a larger context", "model", model, "context", size, "err", err)
			return
		}
		slog.Info("model loaded", "model", model, "context", size)
		return
	}
}

// modelAPI makes one call to LM Studio's own API, decoding the answer into out when given.
func (c *Client) modelAPI(ctx context.Context, timeout time.Duration, method, url string, body, out any) error {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body) // only strings and numbers are passed here
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, rd)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json") // LM Studio answers 415 without it
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxModelsBody))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, clip(string(raw), 300))
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return errors.New("answer is not JSON")
	}
	return nil
}
