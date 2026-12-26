package config

import "testing"

func TestRelayWebSocketURLMatchesServerRoute(t *testing.T) {
	tests := []struct {
		name string
		serverURL string
		want string
	}{
		{name: "https", serverURL: "https://shell.momken.com", want: "wss://shell.momken.com/ws/agent"},
		{name: "http loopback", serverURL: "http://127.0.0.1:3000", want: "ws://127.0.0.1:3000/ws/agent"},
		{name: "explicit websocket base", serverURL: "wss://shell.momken.com", want: "wss://shell.momken.com/ws/agent"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := RelayWebSocketURL(tt.serverURL); got != tt.want {
				t.Fatalf("RelayWebSocketURL(%q) = %q, want %q", tt.serverURL, got, tt.want)
			}
		})
	}
}
