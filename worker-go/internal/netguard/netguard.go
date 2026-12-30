// Package netguard is the HTTP client for addresses readers give: feeds and the articles they
// link to. Since anyone signed in may add a feed, the server must not be a way into the home
// network: a connection to a loopback, private, link-local, CGNAT (Tailscale) or otherwise
// non-public address is refused. The check runs on the address actually dialled, after DNS and
// on every redirect, so a public name that resolves to a private address is refused too.
//
// NEWS_FETCH_PRIVATE=1 lets private addresses through: for tests against local servers, or a
// setup whose feeds really are on the local network.
package netguard

import (
	"errors"
	"net"
	"net/http"
	"os"
	"syscall"
	"time"
)

// ErrPrivate is a refused connection to a non-public address.
var ErrPrivate = errors.New("netguard: not a public address")

var notPublic = func() []*net.IPNet {
	var out []*net.IPNet
	for _, c := range []string{
		"0.0.0.0/8",      // "this network"
		"100.64.0.0/10",  // carrier-grade NAT, Tailscale
		"192.0.0.0/24",   // IETF protocol assignments
		"198.18.0.0/15",  // benchmarking
		"240.0.0.0/4",    // reserved, broadcast
		"64:ff9b:1::/48", // local-use NAT64
		"2001:db8::/32",  // documentation
	} {
		_, n, err := net.ParseCIDR(c)
		if err != nil {
			panic(err)
		}
		out = append(out, n)
	}
	return out
}()

// Public says whether ip is an address on the public internet.
func Public(ip net.IP) bool {
	if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsInterfaceLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	for _, n := range notPublic {
		if n.Contains(ip) {
			return false
		}
	}
	return true
}

// control refuses the dial unless the address is public (or NEWS_FETCH_PRIVATE=1).
func control(_, address string, _ syscall.RawConn) error {
	if os.Getenv("NEWS_FETCH_PRIVATE") == "1" {
		return nil
	}
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	if !Public(net.ParseIP(host)) {
		return ErrPrivate
	}
	return nil
}

// Client is an http.Client that only reaches public addresses, with that overall timeout. It
// uses no proxy: the proxy's own address would be the one checked.
func Client(timeout time.Duration) *http.Client {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.Proxy = nil
	tr.DialContext = (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second, Control: control}).DialContext
	return &http.Client{Timeout: timeout, Transport: tr}
}
