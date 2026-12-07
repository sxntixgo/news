package web

// Werkzeug password hashes, both ways: "method$salt$hexdigest" with method "scrypt:N:r:p" or
// "pbkdf2:<hash>[:iterations]". New hashes are scrypt with Werkzeug's defaults, so the Python
// server verifies what this one writes (and the reverse covers every existing account).

import (
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/sha512"
	"crypto/subtle"
	"encoding/hex"
	"hash"
	"math/big"
	"strconv"
	"strings"

	"golang.org/x/crypto/pbkdf2"
	"golang.org/x/crypto/scrypt"
)

const saltChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

func randomString(n int, alphabet string) string {
	var b strings.Builder
	max := big.NewInt(int64(len(alphabet)))
	for i := 0; i < n; i++ {
		k, err := rand.Int(rand.Reader, max)
		if err != nil {
			panic(err)
		}
		b.WriteByte(alphabet[k.Int64()])
	}
	return b.String()
}

func hashPassword(password string) string {
	salt := randomString(16, saltChars)
	dk, err := scrypt.Key([]byte(password), []byte(salt), 32768, 8, 1, 64)
	if err != nil {
		panic(err)
	}
	return "scrypt:32768:8:1$" + salt + "$" + hex.EncodeToString(dk)
}

func verifyPassword(stored, password string) bool {
	parts := strings.SplitN(stored, "$", 3)
	if len(parts) != 3 {
		return false
	}
	method, salt, want := parts[0], parts[1], parts[2]
	got, ok := derive(method, salt, password)
	return ok && subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

func derive(method, salt, password string) (string, bool) {
	args := strings.Split(method, ":")
	switch args[0] {
	case "scrypt":
		n, r, p := 32768, 8, 1
		if len(args) == 4 {
			var e1, e2, e3 error
			n, e1 = strconv.Atoi(args[1])
			r, e2 = strconv.Atoi(args[2])
			p, e3 = strconv.Atoi(args[3])
			if e1 != nil || e2 != nil || e3 != nil {
				return "", false
			}
		} else if len(args) != 1 {
			return "", false
		}
		dk, err := scrypt.Key([]byte(password), []byte(salt), n, r, p, 64)
		if err != nil {
			return "", false
		}
		return hex.EncodeToString(dk), true
	case "pbkdf2":
		if len(args) < 2 || len(args) > 3 {
			return "", false
		}
		iter := 600000
		if len(args) == 3 {
			var err error
			if iter, err = strconv.Atoi(args[2]); err != nil {
				return "", false
			}
		}
		var h func() hash.Hash
		switch args[1] {
		case "sha256":
			h = sha256.New
		case "sha512":
			h = sha512.New
		case "sha1":
			h = sha1.New
		default:
			return "", false
		}
		size := h().Size()
		return hex.EncodeToString(pbkdf2.Key([]byte(password), []byte(salt), iter, size, h)), true
	}
	return "", false
}
