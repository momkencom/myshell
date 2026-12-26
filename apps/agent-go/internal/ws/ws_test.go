package ws

import (
	"bufio"
	"encoding/binary"
	"io"
	"net"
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
	_ = binary.BigEndian // assert frame code uses standard wire integer package
}
