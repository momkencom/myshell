package metrics

import (
	"math"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
)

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
