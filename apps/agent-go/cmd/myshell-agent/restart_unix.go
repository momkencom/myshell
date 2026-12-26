//go:build unix

package main

import (
	"os"
	"syscall"
)

func restartSelf() {
	if exe, err := os.Executable(); err == nil {
		_ = syscall.Exec(exe, os.Args, os.Environ())
	}
}
