package web

// Flask's session cookie, byte-compatible both ways, so a reader signed in on the Python server
// stays signed in on this one and back.
//
// itsdangerous URLSafeTimedSerializer, as Flask configures it: salt "cookie-session", HMAC key
// derivation, SHA-1. Layout: [.]base64(payload) "." base64(timestamp) "." base64(signature), where
// the leading dot marks a zlib-compressed payload, base64 is URL-safe without padding, the
// timestamp is the big-endian seconds with leading zero bytes dropped, and the signature is
// HMAC-SHA1(HMAC-SHA1(secret, salt), everything before the last dot).
//
// The session holds plain JSON values only (user_id, _permanent, oidc_pending), so Flask's
// TaggedJSONSerializer tags never occur: a cookie that carries one is refused, not misread.

import (
	"bytes"
	"compress/zlib"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"time"
)

const sessionSalt = "cookie-session"

var b64 = base64.URLEncoding.WithPadding(base64.NoPadding)

type sessionCodec struct {
	key    []byte
	maxAge time.Duration
	now    func() time.Time
}

func newSessionCodec(secret string, maxAge time.Duration) *sessionCodec {
	m := hmac.New(sha1.New, []byte(secret))
	m.Write([]byte(sessionSalt))
	return &sessionCodec{key: m.Sum(nil), maxAge: maxAge, now: time.Now}
}

func (c *sessionCodec) sign(value []byte) []byte {
	m := hmac.New(sha1.New, c.key)
	m.Write(value)
	return m.Sum(nil)
}

// Encode serializes and signs a session.
func (c *sessionCodec) Encode(s map[string]any) (string, error) {
	raw, err := json.Marshal(s)
	if err != nil {
		return "", err
	}
	var zbuf bytes.Buffer
	zw := zlib.NewWriter(&zbuf)
	zw.Write(raw)
	zw.Close()
	payload := b64.EncodeToString(raw)
	if zbuf.Len() < len(raw)-1 {
		payload = "." + b64.EncodeToString(zbuf.Bytes())
	}
	var ts [8]byte
	binary.BigEndian.PutUint64(ts[:], uint64(c.now().Unix()))
	tsb := bytes.TrimLeft(ts[:], "\x00")
	value := payload + "." + b64.EncodeToString(tsb)
	return value + "." + b64.EncodeToString(c.sign([]byte(value))), nil
}

var errBadSession = errors.New("bad session cookie")

// Decode verifies and parses a cookie; any failure (forged, expired, malformed) is an error and
// the caller treats the request as having no session, as Flask does.
func (c *sessionCodec) Decode(cookie string) (map[string]any, error) {
	i := strings.LastIndexByte(cookie, '.')
	if i < 0 {
		return nil, errBadSession
	}
	value, sig := cookie[:i], cookie[i+1:]
	got, err := b64.DecodeString(sig)
	if err != nil || !hmac.Equal(got, c.sign([]byte(value))) {
		return nil, errBadSession
	}
	j := strings.LastIndexByte(value, '.')
	if j < 0 {
		return nil, errBadSession
	}
	payload, tsPart := value[:j], value[j+1:]
	tsb, err := b64.DecodeString(tsPart)
	if err != nil || len(tsb) > 8 {
		return nil, errBadSession
	}
	var ts uint64
	for _, b := range tsb {
		ts = ts<<8 | uint64(b)
	}
	age := c.now().Sub(time.Unix(int64(ts), 0))
	if c.maxAge > 0 && age > c.maxAge {
		return nil, errBadSession
	}
	compressed := strings.HasPrefix(payload, ".")
	data, err := b64.DecodeString(strings.TrimPrefix(payload, "."))
	if err != nil {
		return nil, errBadSession
	}
	if compressed {
		zr, err := zlib.NewReader(bytes.NewReader(data))
		if err != nil {
			return nil, errBadSession
		}
		if data, err = io.ReadAll(io.LimitReader(zr, 1<<20)); err != nil {
			return nil, errBadSession
		}
	}
	var out map[string]any
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if err := dec.Decode(&out); err != nil || out == nil {
		return nil, errBadSession
	}
	if hasTag(out) {
		return nil, errBadSession
	}
	return out, nil
}

// hasTag: a TaggedJSONSerializer tag is a one-key object whose key is " t", " d", " b", …
func hasTag(v any) bool {
	switch x := v.(type) {
	case map[string]any:
		if len(x) == 1 {
			for k := range x {
				if len(k) == 2 && k[0] == ' ' {
					return true
				}
			}
		}
		for _, e := range x {
			if hasTag(e) {
				return true
			}
		}
	case []any:
		for _, e := range x {
			if hasTag(e) {
				return true
			}
		}
	}
	return false
}
