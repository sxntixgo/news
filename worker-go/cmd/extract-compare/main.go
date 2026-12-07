// Command extract-compare reads "url<TAB>html-file" lines on stdin and prints one JSON object
// per line: {"url", "source", "text"} from the Go extractor rungs. Used by
// scripts/compare_extract.py; not part of the worker image.
package main

import (
	"bufio"
	"encoding/json"
	"os"
	"strings"

	"github.com/sxntixgo/news/worker-go/internal/extract"
)

func main() {
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 1<<20), 1<<20)
	out := json.NewEncoder(os.Stdout)
	for in.Scan() {
		url, path, ok := strings.Cut(in.Text(), "\t")
		if !ok {
			continue
		}
		b, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		text, source := extract.FromHTML(string(b), url)
		_ = out.Encode(map[string]string{"url": url, "source": source, "text": text})
	}
}
