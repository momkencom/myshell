package runtime

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"sync"
	"testing"
	"time"
)

func startTunnelEcho(t *testing.T) (int, func()) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil { t.Fatal(err) }
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil { return }
			go func(c net.Conn) { defer c.Close(); buf := make([]byte, 4096); for { n, e := c.Read(buf); if n > 0 { _, _ = c.Write(buf[:n]) }; if e != nil { return } } }(conn)
		}
	}()
	return ln.Addr().(*net.TCPAddr).Port, func() { _ = ln.Close() }
}

func TestTunnelOpenAcceptsGatewayPayloadAndExpires(t *testing.T) {
	port, closeServer := startTunnelEcho(t)
	defer closeServer()
	manager := NewTunnelManager()
	out, err := manager.Open("tun-abc123", "127.0.0.1", port, 1)
	if err != nil { t.Fatalf("open tunnel: %v", err) }
	var result map[string]any
	if err := json.Unmarshal([]byte(out), &result); err != nil { t.Fatal(err) }
	if result["ok"] != true || result["targetPort"] != float64(port) { t.Fatalf("unexpected open response: %s", out) }
	if _, err := manager.Open("bad-id", "127.0.0.1", port, 1); err == nil { t.Fatal("invalid tunnel id accepted") }
	if _, err := manager.Open("tun-outside", "169.254.169.254", port, 1); err == nil { t.Fatal("non-loopback host accepted") }
	if _, err := manager.Open("tun-badttl", "127.0.0.1", port, MaxTunnelTTLMinutes+1); err == nil { t.Fatal("excessive TTL accepted") }
	manager.CloseAll()
}

func TestTunnelStreamSendsReadyThenForwardsBytes(t *testing.T) {
	port, closeServer := startTunnelEcho(t)
	defer closeServer()
	manager := NewTunnelManager()
	if _, err := manager.Open("tun-stream1", "127.0.0.1", port, 5); err != nil { t.Fatal(err) }

	frames := make(chan TunnelOutboundFrame, 8)
	send := func(frame TunnelOutboundFrame) { frames <- frame }
	manager.HandleStreamFrame(TunnelInboundFrame{Type: "tunnel_stream_open", TunnelID: "tun-stream1", StreamID: "str-1"}, send)

	select {
	case frame := <-frames:
		if frame.Type != "tunnel_stream_ready" { t.Fatalf("first frame = %s, want tunnel_stream_ready", frame.Type) }
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for tunnel_stream_ready")
	}

	payload := []byte("persistent-websocket-tunnel")
	manager.HandleStreamFrame(TunnelInboundFrame{
		Type: "tunnel_stream_data", TunnelID: "tun-stream1", StreamID: "str-1",
		ChunkBase64: base64.StdEncoding.EncodeToString(payload),
	}, send)

	select {
	case frame := <-frames:
		if frame.Type != "tunnel_stream_data" { t.Fatalf("frame = %s, want tunnel_stream_data", frame.Type) }
		got, err := base64.StdEncoding.DecodeString(frame.ChunkBase64)
		if err != nil { t.Fatal(err) }
		if string(got) != string(payload) { t.Fatalf("echo = %q, want %q", got, payload) }
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for echoed tunnel data")
	}

	manager.HandleStreamFrame(TunnelInboundFrame{Type: "tunnel_stream_close", TunnelID: "tun-stream1", StreamID: "str-1"}, send)
	manager.CloseAll()
}

func TestTunnelConcurrentStreamOpensRespectPerTunnelLimit(t *testing.T) {
	port, closeServer := startTunnelEcho(t)
	defer closeServer()

	manager := NewTunnelManager()
	if _, err := manager.Open("tun-concurrent", "127.0.0.1", port, 5); err != nil {
		t.Fatal(err)
	}
	defer manager.CloseAll()

	const attempts = MaxStreamsPerTunnel + 8
	frames := make(chan TunnelOutboundFrame, attempts)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < attempts; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			manager.HandleStreamFrame(TunnelInboundFrame{
				Type: "tunnel_stream_open", TunnelID: "tun-concurrent",
				StreamID: fmt.Sprintf("stream-%02d", i),
			}, func(frame TunnelOutboundFrame) {
					// Only the synchronous open result is part of this assertion.
					// Stream reader goroutines may emit data/close frames later.
					if frame.Type == "tunnel_stream_ready" || frame.Type == "tunnel_stream_error" {
						frames <- frame
					}
				})
		}(i)
	}
	close(start)
	wg.Wait()
	close(frames)

	ready, rejected := 0, 0
	for frame := range frames {
		switch frame.Type {
		case "tunnel_stream_ready":
			ready++
		case "tunnel_stream_error":
			rejected++
		default:
			t.Fatalf("unexpected frame type %q", frame.Type)
		}
	}
	if ready != MaxStreamsPerTunnel {
		t.Fatalf("ready streams = %d, want exactly %d", ready, MaxStreamsPerTunnel)
	}
	if rejected != attempts-MaxStreamsPerTunnel {
		t.Fatalf("rejected streams = %d, want %d", rejected, attempts-MaxStreamsPerTunnel)
	}
}
