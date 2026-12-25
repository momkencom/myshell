//go:build unix

package metrics

import "syscall"

func readDiskUsage(root string) (totalBytes uint64, usedBytes uint64) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(root, &st); err != nil {
		return 0, 0
	}
	total := st.Blocks * uint64(st.Bsize)
	avail := st.Bavail * uint64(st.Bsize)
	if avail > total {
		return total, 0
	}
	return total, total - avail
}
