package runtime

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"regexp"
	"strconv"
	"sync"
	"time"
)

const (
	MaxAgentTunnels       = 16
	MaxStreamsPerTunnel   = 32
	MaxTunnelTTLMinutes   = 120
	MaxTunnelChunkBytes   = 64 * 1024
)

var (
	tunnelIDPattern = regexp.MustCompile(`^tun-[a-zA-Z0-9_-]{4,48}$`)
	streamIDPattern = regexp.MustCompile(`^[a-zA-Z0-9._:-]{1,64}$`)
)

type TunnelOutboundFrame struct {
	Type        string `json:"type"`
	TunnelID    string `json:"tunnelId"`
	StreamID    string `json:"streamId"`
	ChunkBase64 string `json:"chunkBase64,omitempty"`
	Reason      string `json:"reason,omitempty"`
}

type TunnelInboundFrame struct {
	Type        string `json:"type"`
	TunnelID    string `json:"tunnelId"`
	StreamID    string `json:"streamId"`
	ChunkBase64 string `json:"chunkBase64,omitempty"`
	Reason      string `json:"reason,omitempty"`
}

type tunnelBinding struct {
	tunnelID  string
	host      string
	port      int
	expiresAt time.Time
	timer     *time.Timer
}

type TunnelManager struct {
	mu       sync.Mutex
	bindings map[string]tunnelBinding
	streams  map[string]net.Conn
}

func NewTunnelManager() *TunnelManager {
	return &TunnelManager{
		bindings: map[string]tunnelBinding{},
		streams:  map[string]net.Conn{},
	}
}

func validLoopbackHost(host string) bool {
	switch host {
	case "", "127.0.0.1", "localhost", "::1":
		return true
	default:
		return false
	}
}

func (m *TunnelManager) Open(tunnelID, targetHost string, remotePort, ttlMinutes int) (string, error) {
	if !tunnelIDPattern.MatchString(tunnelID) {
		return "", fmt.Errorf("invalid-tunnel-id")
	}
	if !validLoopbackHost(targetHost) {
		return "", fmt.Errorf("tunnel-target-must-be-loopback")
	}
	if remotePort < 1024 || remotePort > 65535 {
		return "", fmt.Errorf("invalid-tunnel-port")
	}
	if ttlMinutes == 0 {
		ttlMinutes = 15
	}
	if ttlMinutes < 1 || ttlMinutes > MaxTunnelTTLMinutes {
		return "", fmt.Errorf("invalid-tunnel-ttl")
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	for id, binding := range m.bindings {
		if !binding.expiresAt.After(now) {
			m.closeLocked(id)
		}
	}
	if _, exists := m.bindings[tunnelID]; !exists && len(m.bindings) >= MaxAgentTunnels {
		return "", fmt.Errorf("max-active-tunnels-reached")
	}
	m.closeLocked(tunnelID)
	normalizedHost := targetHost
	if normalizedHost == "" || normalizedHost == "localhost" {
		normalizedHost = "127.0.0.1"
	}
	expiresAt := now.Add(time.Duration(ttlMinutes) * time.Minute)
	binding := tunnelBinding{tunnelID: tunnelID, host: normalizedHost, port: remotePort, expiresAt: expiresAt}
	binding.timer = time.AfterFunc(time.Until(expiresAt), func() { m.Close(tunnelID) })
	m.bindings[tunnelID] = binding
	out, _ := json.Marshal(map[string]any{
		"ok": true, "tunnelId": tunnelID, "targetHost": normalizedHost,
		"targetPort": remotePort, "expiresAt": expiresAt.UTC().Format(time.RFC3339),
	})
	return string(out), nil
}

func (m *TunnelManager) countStreamsLocked(tunnelID string) int {
	prefix := tunnelID + ":"
	count := 0
	for key := range m.streams {
		if len(key) >= len(prefix) && key[:len(prefix)] == prefix {
			count++
		}
	}
	return count
}

func (m *TunnelManager) closeLocked(tunnelID string) {
	if binding, ok := m.bindings[tunnelID]; ok && binding.timer != nil {
		binding.timer.Stop()
	}
	delete(m.bindings, tunnelID)
	prefix := tunnelID + ":"
	for key, conn := range m.streams {
		if len(key) >= len(prefix) && key[:len(prefix)] == prefix {
			_ = conn.Close()
			delete(m.streams, key)
		}
	}
}

func (m *TunnelManager) Close(tunnelID string) string {
	m.mu.Lock()
	m.closeLocked(tunnelID)
	m.mu.Unlock()
	out, _ := json.Marshal(map[string]any{"closed": true, "tunnelId": tunnelID})
	return string(out)
}

func (m *TunnelManager) Probe(remotePort int) (string, error) {
	if remotePort < 1024 || remotePort > 65535 {
		return "", fmt.Errorf("invalid-port")
	}
	start := time.Now()
	conn, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(remotePort)), 2*time.Second)
	if err != nil {
		out, _ := json.Marshal(map[string]any{"reachable": false, "port": remotePort, "error": "loopback-target-unreachable"})
		return string(out), nil
	}
	_ = conn.Close()
	out, _ := json.Marshal(map[string]any{
		"reachable": true, "port": remotePort, "latencyMs": time.Since(start).Milliseconds(),
	})
	return string(out), nil
}

func (m *TunnelManager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id := range m.bindings {
		m.closeLocked(id)
	}
	for key, conn := range m.streams {
		_ = conn.Close()
		delete(m.streams, key)
	}
	m.bindings = map[string]tunnelBinding{}
}

func (m *TunnelManager) HandleStreamFrame(frame TunnelInboundFrame, send func(TunnelOutboundFrame)) {
	if !tunnelIDPattern.MatchString(frame.TunnelID) || !streamIDPattern.MatchString(frame.StreamID) {
		send(TunnelOutboundFrame{Type: "tunnel_stream_error", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "invalid-stream-id"})
		return
	}
	key := frame.TunnelID + ":" + frame.StreamID
	switch frame.Type {
	case "tunnel_stream_open":
		m.mu.Lock()
		binding, ok := m.bindings[frame.TunnelID]
		if !ok || !binding.expiresAt.After(time.Now()) {
			if ok { m.closeLocked(frame.TunnelID) }
			m.mu.Unlock()
			send(TunnelOutboundFrame{Type: "tunnel_stream_error", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "tunnel-not-active"})
			return
		}
		if _, exists := m.streams[key]; exists {
			m.mu.Unlock()
			return
		}
		if m.countStreamsLocked(frame.TunnelID) >= MaxStreamsPerTunnel {
			m.mu.Unlock()
			send(TunnelOutboundFrame{Type: "tunnel_stream_error", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "max-tunnel-streams-reached"})
			return
		}
		host := binding.host
		if host == "" {
			host = "127.0.0.1"
		}
		port := binding.port
		m.mu.Unlock()

		conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, strconv.Itoa(port)), 5*time.Second)
		if err != nil {
			send(TunnelOutboundFrame{Type: "tunnel_stream_error", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "dial-failed"})
			return
		}
		m.mu.Lock()
		current, stillActive := m.bindings[frame.TunnelID]
		// The dial happens without the manager lock. Re-check the per-tunnel
		// stream limit after dialing so concurrent opens cannot exceed the cap.
		if !stillActive || !current.expiresAt.After(time.Now()) {
			m.mu.Unlock()
			_ = conn.Close()
			send(TunnelOutboundFrame{Type: "tunnel_stream_error", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "tunnel-not-active"})
			return
		}
		if m.streams[key] != nil {
			m.mu.Unlock()
			_ = conn.Close()
			return
		}
		if m.countStreamsLocked(frame.TunnelID) >= MaxStreamsPerTunnel {
			m.mu.Unlock()
			_ = conn.Close()
			send(TunnelOutboundFrame{Type: "tunnel_stream_error", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "max-tunnel-streams-reached"})
			return
		}
		m.streams[key] = conn
		m.mu.Unlock()

		send(TunnelOutboundFrame{Type: "tunnel_stream_ready", TunnelID: frame.TunnelID, StreamID: frame.StreamID})
		go func() {
			buf := make([]byte, 32*1024)
			for {
				n, readErr := conn.Read(buf)
				if n > 0 {
					send(TunnelOutboundFrame{
						Type: "tunnel_stream_data", TunnelID: frame.TunnelID,
						StreamID: frame.StreamID, ChunkBase64: base64.StdEncoding.EncodeToString(buf[:n]),
					})
				}
				if readErr != nil {
					reason := "read-error"
					if readErr == io.EOF { reason = "remote-eof" }
					m.mu.Lock()
					if m.streams[key] == conn { delete(m.streams, key) }
					m.mu.Unlock()
					_ = conn.Close()
					send(TunnelOutboundFrame{Type: "tunnel_stream_close", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: reason})
					return
				}
			}
		}()

	case "tunnel_stream_data":
		m.mu.Lock()
		conn := m.streams[key]
		m.mu.Unlock()
		if conn == nil || frame.ChunkBase64 == "" { return }
		if len(frame.ChunkBase64) > ((MaxTunnelChunkBytes+2)/3)*4 {
			_ = conn.Close()
			m.mu.Lock()
			if m.streams[key] == conn { delete(m.streams, key) }
			m.mu.Unlock()
			send(TunnelOutboundFrame{Type: "tunnel_stream_error", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "stream-chunk-too-large"})
			return
		}
		data, err := base64.StdEncoding.DecodeString(frame.ChunkBase64)
		if err != nil || len(data) > MaxTunnelChunkBytes {
			_ = conn.Close()
			m.mu.Lock()
			if m.streams[key] == conn { delete(m.streams, key) }
			m.mu.Unlock()
			send(TunnelOutboundFrame{Type: "tunnel_stream_error", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "invalid-stream-data"})
			return
		}
		_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
		for len(data) > 0 {
			n, writeErr := conn.Write(data)
			if writeErr != nil || n == 0 {
				_ = conn.Close()
				m.mu.Lock()
				if m.streams[key] == conn { delete(m.streams, key) }
				m.mu.Unlock()
				send(TunnelOutboundFrame{Type: "tunnel_stream_close", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "write-error"})
				return
			}
			data = data[n:]
		}

	case "tunnel_stream_close":
		m.mu.Lock()
		conn := m.streams[key]
		delete(m.streams, key)
		m.mu.Unlock()
		if conn != nil { _ = conn.Close() }
	}
}
