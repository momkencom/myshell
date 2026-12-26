package ws

import (
	"bufio"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

type oneByteWriter struct { data []byte }
func (w *oneByteWriter) Write(p []byte) (int, error) {
	if len(p) == 0 { return 0, nil }
	w.data = append(w.data, p[0])
	return 1, nil
}

func TestWriteAllHandlesShortWrites(t *testing.T) {
	writer := &oneByteWriter{}
	want := []byte("complete-websocket-frame")
	if err := writeAll(writer, want); err != nil { t.Fatal(err) }
	if string(writer.data) != string(want) { t.Fatalf("writeAll = %q, want %q", writer.data, want) }
}

func TestPingWritesMaskedControlFrame(t *testing.T) {
	client, server := net.Pipe()
	defer client.Close()
	defer server.Close()
	conn := &Conn{raw: client, br: bufio.NewReader(client)}
	done := make(chan error, 1)
	go func() { done <- conn.Ping([]byte("probe")) }()

	var header [2]byte
	if _, err := io.ReadFull(server, header[:]); err != nil { t.Fatal(err) }
	if header[0] != 0x89 { t.Fatalf("opcode byte = %#x, want ping+FIN", header[0]) }
	if header[1]&0x80 == 0 || int(header[1]&0x7f) != len("probe") { t.Fatalf("invalid masked ping length: %#x", header[1]) }
	var mask [4]byte
	if _, err := io.ReadFull(server, mask[:]); err != nil { t.Fatal(err) }
	payload := make([]byte, len("probe"))
	if _, err := io.ReadFull(server, payload); err != nil { t.Fatal(err) }
	for i := range payload { payload[i] ^= mask[i%4] }
	if string(payload) != "probe" { t.Fatalf("ping payload = %q", payload) }
	if err := <-done; err != nil { t.Fatal(err) }
	if err := conn.SetReadDeadline(time.Now().Add(time.Second)); err != nil { t.Fatal(err) }
}

func TestReadTimeoutRefreshesAcrossControlFrames(t *testing.T) {
	client, server := net.Pipe()
	defer client.Close()
	defer server.Close()
	conn := &Conn{raw: client, br: bufio.NewReader(client)}
	if err := conn.SetReadTimeout(100 * time.Millisecond); err != nil { t.Fatal(err) }

	serverDone := make(chan error, 1)
	go func() {
		readPong := func() error {
			var hdr [2]byte
			if _, err := io.ReadFull(server, hdr[:]); err != nil { return err }
			length := int(hdr[1] & 0x7f)
			if hdr[1]&0x80 == 0 { return io.ErrUnexpectedEOF }
			var mask [4]byte
			if _, err := io.ReadFull(server, mask[:]); err != nil { return err }
			payload := make([]byte, length)
			if _, err := io.ReadFull(server, payload); err != nil { return err }
			for i := range payload { payload[i] ^= mask[i%4] }
			if hdr[0] != 0x8a || string(payload) != "x" { return io.ErrUnexpectedEOF }
			return nil
		}
		if _, err := server.Write([]byte{0x89, 0x01, 'x'}); err != nil { serverDone <- err; return }
		if err := readPong(); err != nil { serverDone <- err; return }
		time.Sleep(60 * time.Millisecond)
		if _, err := server.Write([]byte{0x89, 0x01, 'x'}); err != nil { serverDone <- err; return }
		if err := readPong(); err != nil { serverDone <- err; return }
		time.Sleep(60 * time.Millisecond)
		_, err := server.Write([]byte{0x81, 0x02, 'o', 'k'})
		serverDone <- err
	}()

	got, err := conn.ReadText()
	if err != nil { t.Fatalf("ReadText expired despite recent control frames: %v", err) }
	if string(got) != "ok" { t.Fatalf("ReadText = %q, want ok", got) }
	if err := <-serverDone; err != nil { t.Fatal(err) }
}

func TestDialRejectsCRLFInHeaders(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		if c, acceptErr := ln.Accept(); acceptErr == nil {
			_ = c.Close()
		}
	}()
	h := http.Header{}
	h.Set("X-Injected", "ok\r\nEvil: true")
	if _, err := Dial("ws://"+ln.Addr().String()+"/ws", h, time.Second); err == nil || !strings.Contains(err.Error(), "invalid-header") {
		t.Fatalf("expected invalid-header error, got %v", err)
	}
}

func TestReadTextRejectsOversizedOrFragmentedControlFrame(t *testing.T) {
	client, server := net.Pipe()
	defer client.Close()
	defer server.Close()
	conn := &Conn{raw: client, br: bufio.NewReader(client)}
	go func() {
		// Ping opcode with extended length 126 (invalid RFC 6455 control frame)
		_, _ = server.Write([]byte{0x89, 126, 0x00, 130})
	}()
	if _, err := conn.ReadText(); err == nil || !strings.Contains(err.Error(), "invalid-control-frame") {
		t.Fatalf("expected invalid-control-frame error, got %v", err)
	}
}
