package netguard

import (
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestPublic(t *testing.T) {
	for addr, want := range map[string]bool{
		"93.184.215.14": true, "2606:4700::1111": true, "8.8.8.8": true,
		"127.0.0.1": false, "::1": false, "10.200.0.1": false, "172.20.0.2": false, "172.16.0.1": false,
		"169.254.169.254": false, "100.100.100.100": false, "0.0.0.0": false, "::": false, "fd00::1": false,
		"fe80::1": false, "224.0.0.1": false, "255.255.255.255": false, "::ffff:127.0.0.1": false,
		"::ffff:10.9.8.7": false, "2001:db8::1": false, "198.18.0.1": false, "192.0.0.8": false,
	} {
		if got := Public(net.ParseIP(addr)); got != want {
			t.Errorf("Public(%s) = %v, want %v", addr, got, want)
		}
	}
	if Public(nil) {
		t.Error("nil is public")
	}
}

func TestTheClientRefusesALocalServerUnlessAllowed(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	c := Client(5 * time.Second)
	if _, err := c.Get(srv.URL); !errors.Is(err, ErrPrivate) {
		t.Fatalf("local server: %v, want ErrPrivate", err)
	}
	t.Setenv("NEWS_FETCH_PRIVATE", "1")
	resp, err := c.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
}

func TestABadAddressIsAnError(t *testing.T) {
	if err := control("tcp", "no-port", nil); err == nil {
		t.Error("an address without a port passed")
	}
}
