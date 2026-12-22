package migrate

import (
	"embed"
	"fmt"
	"strings"
)

//go:embed sql/*.sql
var sqlFS embed.FS

// migrationSQL reads a revision's SQL from the binary, so migrating needs no
// files on disk beside the executable.
func migrationSQL(file string) (string, error) {
	b, err := sqlFS.ReadFile(file)
	if err != nil {
		return "", fmt.Errorf("migrate: embedded sql/%s missing: %w", file, err)
	}
	return string(b), nil
}

// hasStatements reports whether SQL holds anything to execute after comment and
// blank lines are dropped. 08_b3f1c07d4a52.sql is documentation only — its work
// is the Go step — and sending a comment-only string as a query is an empty
// query response rather than something worth depending on.
func hasStatements(sql string) bool {
	for _, line := range strings.Split(sql, "\n") {
		if t := strings.TrimSpace(line); t != "" && !strings.HasPrefix(t, "--") {
			return true
		}
	}
	return false
}
