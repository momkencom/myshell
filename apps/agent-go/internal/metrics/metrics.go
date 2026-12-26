package metrics

import (
	"math"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

type cpuSample struct {
	idle  uint64
	total uint64
	valid bool
}

var (
	cpuSampleMu   sync.Mutex
	prevCPUSample cpuSample
)

func parseProcStatCPU(raw string) (idle, total uint64, ok bool) {
	for _, line := range strings.Split(raw, "\n") {
		if !strings.HasPrefix(line, "cpu ") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 5 {
			return 0, 0, false
		}
		var sum uint64
		var idleTicks, iowaitTicks uint64
		for i := 1; i < len(fields); i++ {
			v, err := strconv.ParseUint(fields[i], 10, 64)
			if err != nil {
				return 0, 0, false
			}
			sum += v
			if i == 4 {
				idleTicks = v
			} else if i == 5 {
				iowaitTicks = v
			}
		}
		return idleTicks + iowaitTicks, sum, sum > 0
	}
	return 0, 0, false
}

func sampleLinuxCPUPercent() (float64, bool) {
	raw, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0, false
	}
	idle, total, ok := parseProcStatCPU(string(raw))
	if !ok {
		return 0, false
	}
	cpuSampleMu.Lock()
	prev := prevCPUSample
	prevCPUSample = cpuSample{idle: idle, total: total, valid: true}
	cpuSampleMu.Unlock()
	if !prev.valid || total <= prev.total || idle < prev.idle {
		return 0, false
	}
	totalDelta := float64(total - prev.total)
	idleDelta := float64(idle - prev.idle)
	pct := ((totalDelta - idleDelta) / totalDelta) * 100
	if pct < 0 {
		pct = 0
	} else if pct > 100 {
		pct = 100
	}
	return round1(pct), true
}

type Snapshot struct {
	CPUPercent    float64 `json:"cpuPercent"`
	CPUCores      int     `json:"cpuCores"`
	MemoryUsedMB  float64 `json:"memoryUsedMb"`
	MemoryTotalMB float64 `json:"memoryTotalMb"`
	MemoryPercent float64 `json:"memoryPercent"`
	DiskUsedGB    float64 `json:"diskUsedGb,omitempty"`
	DiskTotalGB   float64 `json:"diskTotalGb,omitempty"`
	DiskPercent   float64 `json:"diskPercent,omitempty"`
	LoadAvg1m     float64 `json:"loadAvg1m,omitempty"`
	UptimeSeconds float64 `json:"uptimeSeconds,omitempty"`
	CollectedAt   string  `json:"collectedAt"`
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}

func Collect() Snapshot {
	snap := Snapshot{
		CPUCores:    runtime.NumCPU(),
		CollectedAt: time.Now().UTC().Format(time.RFC3339),
	}

	if loadRaw, err := os.ReadFile("/proc/loadavg"); err == nil {
		fields := strings.Fields(string(loadRaw))
		if len(fields) > 0 {
			if load1, err := strconv.ParseFloat(fields[0], 64); err == nil {
				snap.LoadAvg1m = round1(load1)
				if snap.CPUCores > 0 {
					pct := (load1 / float64(snap.CPUCores)) * 100
					if pct > 100 {
						pct = 100
					}
					snap.CPUPercent = round1(pct)
				}
			}
		}
	}
	if cpuPct, ok := sampleLinuxCPUPercent(); ok {
		snap.CPUPercent = cpuPct
	}

	if upRaw, err := os.ReadFile("/proc/uptime"); err == nil {
		fields := strings.Fields(string(upRaw))
		if len(fields) > 0 {
			if up, err := strconv.ParseFloat(fields[0], 64); err == nil {
				snap.UptimeSeconds = math.Floor(up)
			}
		}
	}

	if memRaw, err := os.ReadFile("/proc/meminfo"); err == nil {
		var totalKB, availKB float64
		for _, line := range strings.Split(string(memRaw), "\n") {
			fields := strings.Fields(line)
			if len(fields) < 2 {
				continue
			}
			val, err := strconv.ParseFloat(fields[1], 64)
			if err != nil {
				continue
			}
			switch fields[0] {
			case "MemTotal:":
				totalKB = val
			case "MemAvailable:":
				availKB = val
			}
		}
		if totalKB > 0 {
			usedKB := totalKB - availKB
			if usedKB < 0 {
				usedKB = 0
			}
			snap.MemoryTotalMB = round1(totalKB / 1024)
			snap.MemoryUsedMB = round1(usedKB / 1024)
			snap.MemoryPercent = round1((usedKB / totalKB) * 100)
		}
	}

	diskTotal, diskUsed := readDiskUsage("/")
	if diskTotal > 0 {
		snap.DiskTotalGB = round1(float64(diskTotal) / (1024 * 1024 * 1024))
		snap.DiskUsedGB = round1(float64(diskUsed) / (1024 * 1024 * 1024))
		snap.DiskPercent = round1((float64(diskUsed) / float64(diskTotal)) * 100)
	}

	return snap
}
