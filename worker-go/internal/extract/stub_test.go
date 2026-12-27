package extract

import "testing"

func TestWithoutStub(t *testing.T) {
	for _, c := range []struct{ name, in, want string }{
		{"an hnrss link post is nothing but the stub",
			"Article URL: https://example.org/pill Comments URL: https://news.ycombinator.com/item?id=51055663 Points: 203 # Comments: 47", ""},
		{"the same, one line each",
			"Article URL: https://example.org/pill\nComments URL: https://news.ycombinator.com/item?id=1\nPoints: 3\n# Comments: 0\n", ""},
		{"an Ask HN keeps what was asked",
			"What do you use for backups? I run restic nightly. Comments URL: https://news.ycombinator.com/item?id=2 Points: 12 # Comments: 9",
			"What do you use for backups? I run restic nightly."},
		{"a Reddit post keeps its own words",
			"Look at this graph. submitted by /u/someone [link] [comments]", "Look at this graph."},
		{"a Reddit link post is nothing", "submitted by /u/someone [link] [comments]", ""},
		{"an ordinary body is untouched", "  The council voted.\n\nIt passed.  ", "  The council voted.\n\nIt passed.  "},
		{"a body that only mentions a URL keeps its words", "Paste the URL: then press Go.", "Paste the URL: then press Go."},
	} {
		if got := WithoutStub(c.in); got != c.want {
			t.Errorf("%s: WithoutStub(%q) = %q, want %q", c.name, c.in, got, c.want)
		}
	}
}
