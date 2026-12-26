package qr

import (
	"strings"
	"testing"
)

func TestRenderTerminalProducesHalfBlockQR(t *testing.T) {
	out := RenderTerminal("https://shell.example.com/verify?code=ABCD-12345")
	if out == "" {
		t.Fatalf("expected non-empty QR output for valid URL")
	}
	if !strings.ContainsAny(out, "█▀▄ ") {
		t.Fatalf("expected Unicode half-block characters in QR output")
	}
	lines := strings.Split(strings.TrimSuffix(out, "\n"), "\n")
	if len(lines) < 12 {
		t.Fatalf("expected multi-line QR matrix, got %d lines", len(lines))
	}
}

func TestRenderTerminalReturnsEmptyWhenOversized(t *testing.T) {
	oversized := "https://example.com/" + strings.Repeat("a", 160)
	if got := RenderTerminal(oversized); got != "" {
		t.Fatalf("expected empty string for oversized payload, got %d bytes", len(got))
	}
}
