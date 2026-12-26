package ws

import (
	"bufio"
	"crypto/rand"
	"crypto/sha1"
	"crypto/tls"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	MaxPayloadBytes = 8 * 1024 * 1024
	wsGUID          = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
)

type Conn struct {
	raw         net.Conn
	br          *bufio.Reader
	mu          sync.Mutex
	closed      bool
	readTimeout atomic.Int64
}

// Dial opens an RFC 6455 WebSocket connection over wss:// (or ws:// on loopback)
// with zero external dependencies.
func Dial(rawURL string, headers http.Header, timeout time.Duration) (*Conn, error) {
	if strings.ContainsAny(rawURL, "\r\n\x00") {
		return nil, errors.New("websocket-invalid-url")
	}
	u, err := url.Parse(rawURL)
	if err != nil || u.Host == "" {
		return nil, errors.New("websocket-invalid-url")
	}
	if u.User != nil {
		return nil, errors.New("websocket-url-userinfo-not-allowed")
	}
	if strings.ContainsAny(u.Host, "\r\n\x00") || strings.ContainsAny(u.RequestURI(), "\r\n\x00") {
		return nil, errors.New("websocket-invalid-url")
	}
	hostLower := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	isLocal := hostLower == "localhost" || hostLower == "127.0.0.1" || hostLower == "::1"
	if u.Scheme != "wss" && !(isLocal && u.Scheme == "ws") {
		return nil, errors.New("agent-transport-requires-wss")
	}

	host := u.Host
	if u.Port() == "" {
		if u.Scheme == "wss" {
			host = net.JoinHostPort(u.Hostname(), "443")
		} else {
			host = net.JoinHostPort(u.Hostname(), "80")
		}
	}

	dialer := &net.Dialer{Timeout: timeout}
	var nc net.Conn
	if u.Scheme == "wss" {
		nc, err = tls.DialWithDialer(dialer, "tcp", host, &tls.Config{
			ServerName: u.Hostname(),
			MinVersion: tls.VersionTLS12,
		})
	} else {
		nc, err = dialer.Dial("tcp", host)
	}
	if err != nil {
		return nil, err
	}
	if tcp, ok := nc.(*net.TCPConn); ok {
		_ = tcp.SetKeepAlive(true)
		_ = tcp.SetKeepAlivePeriod(30 * time.Second)
	} else if tlsConn, ok := nc.(*tls.Conn); ok {
		if tcp, ok := tlsConn.NetConn().(*net.TCPConn); ok {
			_ = tcp.SetKeepAlive(true)
			_ = tcp.SetKeepAlivePeriod(30 * time.Second)
		}
	}
	_ = nc.SetDeadline(time.Now().Add(timeout))

	keyBytes := make([]byte, 16)
	if _, err := rand.Read(keyBytes); err != nil {
		_ = nc.Close()
		return nil, err
	}
	wsKey := base64.StdEncoding.EncodeToString(keyBytes)

	reqURI := u.RequestURI()
	if reqURI == "" {
		reqURI = "/"
	}
	var req strings.Builder
	fmt.Fprintf(&req, "GET %s HTTP/1.1\r\n", reqURI)
	fmt.Fprintf(&req, "Host: %s\r\n", u.Host)
	req.WriteString("Upgrade: websocket\r\n")
	req.WriteString("Connection: Upgrade\r\n")
	fmt.Fprintf(&req, "Sec-WebSocket-Key: %s\r\n", wsKey)
	req.WriteString("Sec-WebSocket-Version: 13\r\n")
	for k, vals := range headers {
		if strings.ContainsAny(k, "\r\n\x00:") {
			_ = nc.Close()
			return nil, errors.New("websocket-invalid-header")
		}
		for _, v := range vals {
			if strings.ContainsAny(v, "\r\n\x00") {
				_ = nc.Close()
				return nil, errors.New("websocket-invalid-header")
			}
			fmt.Fprintf(&req, "%s: %s\r\n", k, v)
		}
	}
	req.WriteString("\r\n")

	if _, err := nc.Write([]byte(req.String())); err != nil {
		_ = nc.Close()
		return nil, err
	}

	br := bufio.NewReaderSize(nc, 32*1024)
	resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodGet})
	if err != nil {
		_ = nc.Close()
		return nil, err
	}
	if resp.StatusCode != http.StatusSwitchingProtocols {
		if resp.Body != nil {
			_ = resp.Body.Close()
		}
		_ = nc.Close()
		return nil, fmt.Errorf("websocket-handshake-failed: status=%d", resp.StatusCode)
	}

	h := sha1.New()
	h.Write([]byte(wsKey + wsGUID))
	expectedAccept := base64.StdEncoding.EncodeToString(h.Sum(nil))
	if resp.Header.Get("Sec-WebSocket-Accept") != expectedAccept {
		_ = nc.Close()
		return nil, errors.New("websocket-invalid-accept-header")
	}

	_ = nc.SetDeadline(time.Time{})
	return &Conn{raw: nc, br: br}, nil
}

func (c *Conn) WriteText(payload []byte) error {
	return c.writeFrame(0x1, payload)
}

func (c *Conn) WritePong(payload []byte) error {
	return c.writeFrame(0xA, payload)
}

func (c *Conn) Ping(payload []byte) error {
	if len(payload) > 125 { return errors.New("websocket-control-payload-too-large") }
	return c.writeFrame(0x9, payload)
}

func (c *Conn) SetReadDeadline(deadline time.Time) error {
	return c.raw.SetReadDeadline(deadline)
}

func (c *Conn) SetReadTimeout(timeout time.Duration) error {
	if timeout <= 0 {
		return errors.New("websocket-invalid-read-timeout")
	}
	c.readTimeout.Store(int64(timeout))
	return c.raw.SetReadDeadline(time.Now().Add(timeout))
}

func (c *Conn) Close(code uint16, reason string) error {
	if len(reason) > 123 {
		reason = reason[:123]
	}
	payload := make([]byte, 2+len(reason))
	binary.BigEndian.PutUint16(payload[:2], code)
	copy(payload[2:], reason)

	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return nil
	}
	c.closed = true
	_ = c.raw.SetWriteDeadline(time.Now().Add(2 * time.Second))
	_ = c.writeFrameLocked(0x8, payload)
	err := c.raw.Close()
	c.mu.Unlock()
	return err
}

func (c *Conn) writeFrame(opcode byte, payload []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return net.ErrClosed
	}
	_ = c.raw.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return c.writeFrameLocked(opcode, payload)
}

func (c *Conn) writeFrameLocked(opcode byte, payload []byte) error {
	var hdr [14]byte
	hdr[0] = 0x80 | (opcode & 0x0F)
	n := 2
	length := len(payload)
	switch {
	case length < 126:
		hdr[1] = 0x80 | byte(length)
	case length <= 65535:
		hdr[1] = 0x80 | 126
		binary.BigEndian.PutUint16(hdr[2:4], uint16(length))
		n = 4
	default:
		hdr[1] = 0x80 | 127
		binary.BigEndian.PutUint64(hdr[2:10], uint64(length))
		n = 10
	}

	var mask [4]byte
	if _, err := rand.Read(mask[:]); err != nil {
		return err
	}
	copy(hdr[n:n+4], mask[:])
	n += 4

	masked := make([]byte, length)
	for i := range payload {
		masked[i] = payload[i] ^ mask[i%4]
	}

	if err := writeAll(c.raw, hdr[:n]); err != nil {
		return err
	}
	if length > 0 {
		return writeAll(c.raw, masked)
	}
	return nil
}

// ReadText reads the next complete text message (handling fragmentation and ping/pong).
func (c *Conn) ReadText() ([]byte, error) {
	var assembled []byte
	var inFrag bool

	for {
		// Refresh on every frame, including interleaved control frames. Without
		// this, a healthy stream of ping/pong frames would still hit one stale
		// absolute deadline while ReadText is waiting for the next data message.
		if rt := time.Duration(c.readTimeout.Load()); rt > 0 {
			if err := c.raw.SetReadDeadline(time.Now().Add(rt)); err != nil {
				return nil, err
			}
		}
		var hdr [2]byte
		if _, err := io.ReadFull(c.br, hdr[:]); err != nil {
			return nil, err
		}
		fin := (hdr[0] & 0x80) != 0
		opcode := hdr[0] & 0x0F
		masked := (hdr[1] & 0x80) != 0
		length := int64(hdr[1] & 0x7F)
		if opcode&0x08 != 0 && (!fin || length > 125) {
			return nil, errors.New("websocket-invalid-control-frame")
		}

		switch length {
		case 126:
			var ext [2]byte
			if _, err := io.ReadFull(c.br, ext[:]); err != nil {
				return nil, err
			}
			length = int64(binary.BigEndian.Uint16(ext[:]))
		case 127:
			var ext [8]byte
			if _, err := io.ReadFull(c.br, ext[:]); err != nil {
				return nil, err
			}
			length = int64(binary.BigEndian.Uint64(ext[:]))
		}
		if length < 0 || length+int64(len(assembled)) > MaxPayloadBytes {
			return nil, errors.New("websocket-payload-too-large")
		}

		var mask [4]byte
		if masked {
			if _, err := io.ReadFull(c.br, mask[:]); err != nil {
				return nil, err
			}
		}

		data := make([]byte, length)
		if length > 0 {
			if _, err := io.ReadFull(c.br, data); err != nil {
				return nil, err
			}
			if masked {
				for i := range data {
					data[i] ^= mask[i%4]
				}
			}
		}

		switch opcode {
		case 0x8: // Close
			return nil, io.EOF
		case 0x9: // Ping
			_ = c.WritePong(data)
		case 0xA: // Pong
			continue
		case 0x1, 0x2: // Text / Binary
			if fin && !inFrag {
				return data, nil
			}
			assembled = append(assembled, data...)
			inFrag = true
			if fin {
				return assembled, nil
			}
		case 0x0: // Continuation
			assembled = append(assembled, data...)
			if fin {
				return assembled, nil
			}
		}
	}
}

func writeAll(w io.Writer, data []byte) error {
	for len(data) > 0 {
		n, err := w.Write(data)
		if err != nil { return err }
		if n == 0 { return io.ErrShortWrite }
		data = data[n:]
	}
	return nil
}
