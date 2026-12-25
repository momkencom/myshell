package runtime

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"sync"
	"time"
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
	tunnelID string
	port     int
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

func (m *TunnelManager) Open(tunnelID string, remotePort int) (string, error) {
	if remotePort < 1024 || remotePort > 65535 {
		return "", fmt.Errorf("invalid-tunnel-port:%d", remotePort)
	}
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", remotePort), 3*time.Second)
	if err != nil {
		return "", fmt.Errorf("tunnel-target-unreachable:%w", err)
	}
	_ = conn.Close()

	m.mu.Lock()
	m.bindings[tunnelID] = tunnelBinding{tunnelID: tunnelID, port: remotePort}
	m.mu.Unlock()
	out, _ := json.Marshal(map[string]any{
		"open":       true,
		"tunnelId":   tunnelID,
		"remotePort": remotePort,
	})
	return string(out), nil
}

func (m *TunnelManager) Close(tunnelID string) string {
	m.mu.Lock()
	delete(m.bindings, tunnelID)
	prefix := tunnelID + ":"
	for k, c := range m.streams {
		if len(k) >= len(prefix) && k[:len(prefix)] == prefix {
			_ = c.Close()
			delete(m.streams, k)
		}
	}
	m.mu.Unlock()
	out, _ := json.Marshal(map[string]any{"closed": true, "tunnelId": tunnelID})
	return string(out)
}

func (m *TunnelManager) Probe(remotePort int) (string, error) {
	if remotePort < 1 || remotePort > 65535 {
		return "", fmt.Errorf("invalid-port:%d", remotePort)
	}
	start := time.Now()
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", remotePort), 2*time.Second)
	if err != nil {
		out, _ := json.Marshal(map[string]any{"reachable": false, "port": remotePort, "error": err.Error()})
		return string(out), nil
	}
	_ = conn.Close()
	out, _ := json.Marshal(map[string]any{
		"reachable": true,
		"port":      remotePort,
		"latencyMs": time.Since(start).Milliseconds(),
	})
	return string(out), nil
}

func (m *TunnelManager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for k, c := range m.streams {
		_ = c.Close()
		delete(m.streams, k)
	}
	m.bindings = map[string]tunnelBinding{}
}

func (m *TunnelManager) HandleStreamFrame(frame TunnelInboundFrame, send func(TunnelOutboundFrame)) {
	key := frame.TunnelID + ":" + frame.StreamID
	switch frame.Type {
	case "tunnel_stream_open":
		m.mu.Lock()
		b, ok := m.bindings[frame.TunnelID]
		m.mu.Unlock()
		if !ok {
			send(TunnelOutboundFrame{Type: "tunnel_stream_close", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "tunnel-not-open"})
			return
		}
		conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", b.port), 5*time.Second)
		if err != nil {
			send(TunnelOutboundFrame{Type: "tunnel_stream_close", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "dial-failed"})
			return
		}
		m.mu.Lock()
		m.streams[key] = conn
		m.mu.Unlock()
		go func() {
			buf := make([]byte, 32*1024)
			for {
				n, err := conn.Read(buf)
				if n > 0 {
					send(TunnelOutboundFrame{
						Type:        "tunnel_stream_data",
						TunnelID:    frame.TunnelID,
						StreamID:    frame.StreamID,
						ChunkBase64: base64.StdEncoding.EncodeToString(buf[:n]),
					})
				}
				if err != nil {
					if err != io.EOF {
						send(TunnelOutboundFrame{Type: "tunnel_stream_close", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "read-error"})
					} else {
						send(TunnelOutboundFrame{Type: "tunnel_stream_close", TunnelID: frame.TunnelID, StreamID: frame.StreamID, Reason: "eof"})
					}
					m.mu.Lock()
					delete(m.streams, key)
					m.mu.Unlock()
					_ = conn.Close()
					return
				}
			}
		}()

	case "tunnel_stream_data":
		m.mu.Lock()
		conn, ok := m.streams[key]
		m.mu.Unlock()
		if !ok || frame.ChunkBase64 == "" {
			return
		}
		data, err := base64.StdEncoding.DecodeString(frame.ChunkBase64)
		if err != nil {
			return
		}
		_, _ = conn.Write(data)

	case "tunnel_stream_close":
		m.mu.Lock()
		conn, ok := m.streams[key]
		delete(m.streams, key)
		m.mu.Unlock()
		if ok {
			_ = conn.Close()
		}
	}
}
