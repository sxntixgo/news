package web

import (
	"net/http"
	"strings"
)

const apiPrefix = "/api/v1"

// auth levels, as the Python decorators: none, @api_auth, @api_admin.
const (
	public = iota
	authed
	admin
)

type route struct {
	method string
	parts  []string // literal segments, "{name}" for an int converter
	level  int
	h      func(*ctx)
}

// router matches Flask's url rules closely enough for this app: literal segments and <int:x>
// (digits only), exact trailing slashes, and a 405 (not 404) when the path exists under another
// method. Errors under /api/v1 are JSON; elsewhere they are plain.
type router struct{ routes []route }

func (rt *router) add(method, pattern string, level int, h func(*ctx)) {
	rt.routes = append(rt.routes, route{method: method, parts: strings.Split(strings.Trim(pattern, "/"), "/"), level: level, h: h})
}

func match(parts []string, path []string) (map[string]string, bool) {
	if len(parts) != len(path) {
		return nil, false
	}
	var params map[string]string
	for i, p := range parts {
		if strings.HasPrefix(p, "<") { // a string segment, as Flask's default converter
			if path[i] == "" || path[i] == "\x00" {
				return nil, false
			}
			if params == nil {
				params = map[string]string{}
			}
			params[p[1:len(p)-1]] = path[i]
		} else if strings.HasPrefix(p, "{") {
			seg := path[i]
			if seg == "" {
				return nil, false
			}
			for _, ch := range seg {
				if ch < '0' || ch > '9' {
					return nil, false
				}
			}
			if params == nil {
				params = map[string]string{}
			}
			params[p[1:len(p)-1]] = seg
		} else if p != path[i] {
			return nil, false
		}
	}
	return params, true
}

func (rt *router) serve(s *Server, w http.ResponseWriter, r *http.Request) {
	path := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if r.URL.Path != "/" && strings.HasSuffix(r.URL.Path, "/") {
		path = append(path, "\x00") // no route ends in a slash
	}
	method := r.Method
	if method == http.MethodHead {
		method = http.MethodGet
	}
	pathExists := false
	for _, rte := range rt.routes {
		params, ok := match(rte.parts, path)
		if !ok {
			continue
		}
		pathExists = true
		if rte.method != method {
			continue
		}
		c := &ctx{s: s, w: w, r: r, params: params}
		c.loadSession()
		if rte.level >= authed && !c.authenticate() {
			return
		}
		if rte.level == admin && !c.requireAdmin() {
			return
		}
		rte.h(c)
		return
	}
	api := strings.HasPrefix(r.URL.Path, apiPrefix)
	switch {
	case pathExists && api:
		writeError(w, "That method is not allowed here.", 405)
	case pathExists:
		http.Error(w, "Method Not Allowed", 405)
	case api:
		writeError(w, "No such endpoint.", 404)
	default:
		if s.WebDir != "" {
			s.handleSPA(w, r)
			return
		}
		http.NotFound(w, r)
	}
}
