//go:build tools

// Package deps pins the libraries the port will use, so `go mod download` fetches them up front.
package deps

import (
	_ "github.com/go-shiori/go-readability"
	_ "github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/markusmobius/go-trafilatura"
	_ "github.com/mmcdole/gofeed"
)
