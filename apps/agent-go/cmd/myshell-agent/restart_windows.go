//go:build windows

package main

func restartSelf() {
	// Windows does not support exec-replace; caller cancels the run loop so
	// the service manager restarts the upgraded executable cleanly.
}
