package metrics

import "testing"

func TestParseProcStatCPU(t *testing.T) {
	raw := "cpu  1000 50 300 4000 100 0 20 0 0 0\ncpu0 500 25 150 2000 50 0 10 0 0 0\n"
	idle, total, ok := parseProcStatCPU(raw)
	if !ok {
		t.Fatalf("expected valid /proc/stat parse")
	}
	if idle != 4100 {
		t.Fatalf("idle = %d, want 4100", idle)
	}
	if total != 5470 {
		t.Fatalf("total = %d, want 5470", total)
	}
}

func TestCollectProducesValidBounds(t *testing.T) {
	snap := Collect()
	if snap.CPUCores <= 0 {
		t.Fatalf("expected positive CPUCores, got %d", snap.CPUCores)
	}
	if snap.CPUPercent < 0 || snap.CPUPercent > 100 {
		t.Fatalf("CPUPercent out of range: %v", snap.CPUPercent)
	}
	if snap.CollectedAt == "" {
		t.Fatalf("expected CollectedAt timestamp")
	}
}
