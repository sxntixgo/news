// Command news-worker is the Go port of app/worker.py (see docs/plans/2026-12-04-go-worker-plan.md).
package main

import "os"

func main() { os.Exit(run(os.Args[1:])) }

func run(args []string) int { return 0 }
