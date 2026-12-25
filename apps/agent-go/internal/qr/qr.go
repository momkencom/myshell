package qr

import (
	"fmt"
	"strings"
)

// RenderTerminal renders a compact scannable QR code (EC Level L, Byte mode,
// Versions 1-6) using Unicode half-block characters with zero external deps.
// If data exceeds Version 6 capacity (134 bytes), returns an empty string so
// callers cleanly display the clickable verification URL instead.
func RenderTerminal(data string) string {
	matrix, ok := encode([]byte(data))
	if !ok {
		return ""
	}
	const quiet = 2
	size := len(matrix)
	total := size + quiet*2

	at := func(r, c int) bool {
		mr, mc := r-quiet, c-quiet
		if mr < 0 || mc < 0 || mr >= size || mc >= size {
			return false
		}
		return matrix[mr][mc]
	}

	var b strings.Builder
	for r := 0; r < total; r += 2 {
		for c := 0; c < total; c++ {
			top := at(r, c)
			bot := false
			if r+1 < total {
				bot = at(r+1, c)
			}
			// Invert for light quiet-zone readability on dark terminals:
			// dark module = space, light module = block
			switch {
			case !top && !bot:
				b.WriteString("█")
			case !top && bot:
				b.WriteString("▀")
			case top && !bot:
				b.WriteString("▄")
			default:
				b.WriteByte(' ')
			}
		}
		b.WriteByte('\n')
	}
	return b.String()
}

type versionSpec struct {
	version       int
	size          int
	dataBytes     int
	ecBytesPerBlk int
	alignCenters  []int
}

var versionTable = []versionSpec{
	{1, 21, 19, 7, nil},
	{2, 25, 34, 10, []int{6, 18}},
	{3, 29, 55, 15, []int{6, 22}},
	{4, 33, 80, 20, []int{6, 26}},
	{5, 37, 108, 26, []int{6, 30}},
	{6, 41, 136, 18, []int{6, 34}}, // v6 uses 2 blocks of 68+18
}

func selectVersion(n int) (versionSpec, bool) {
	for _, spec := range versionTable {
		// Byte mode header: 4 bits mode + 8 bits len + n*8 bits data + 4 bits term
		if n+2 <= spec.dataBytes {
			return spec, true
		}
	}
	return versionSpec{}, false
}

func encode(payload []byte) ([][]bool, bool) {
	spec, ok := selectVersion(len(payload))
	if !ok {
		return nil, false
	}

	bits := make([]byte, 0, spec.dataBytes*8)
	appendBits := func(val int, count int) {
		for i := count - 1; i >= 0; i-- {
			bits = append(bits, byte((val>>i)&1))
		}
	}

	appendBits(0b0100, 4) // Byte mode
	appendBits(len(payload), 8)
	for _, by := range payload {
		appendBits(int(by), 8)
	}
	for i := 0; i < 4 && len(bits) < spec.dataBytes*8; i++ {
		bits = append(bits, 0)
	}
	for len(bits)%8 != 0 {
		bits = append(bits, 0)
	}
	data := make([]byte, spec.dataBytes)
	for i := 0; i < len(bits)/8 && i < len(data); i++ {
		var v byte
		for j := 0; j < 8; j++ {
			v = (v << 1) | bits[i*8+j]
		}
		data[i] = v
	}
	padToggle := true
	for i := len(bits) / 8; i < spec.dataBytes; i++ {
		if padToggle {
			data[i] = 0xEC
		} else {
			data[i] = 0x11
		}
		padToggle = !padToggle
	}

	var codewords []byte
	if spec.version == 6 {
		b1 := data[:68]
		b2 := data[68:]
		e1 := rsEncode(b1, spec.ecBytesPerBlk)
		e2 := rsEncode(b2, spec.ecBytesPerBlk)
		for i := 0; i < 68; i++ {
			codewords = append(codewords, b1[i], b2[i])
		}
		for i := 0; i < spec.ecBytesPerBlk; i++ {
			codewords = append(codewords, e1[i], e2[i])
		}
	} else {
		ec := rsEncode(data, spec.ecBytesPerBlk)
		codewords = append(append([]byte{}, data...), ec...)
	}

	n := spec.size
	mat := make([][]bool, n)
	reserved := make([][]bool, n)
	for i := range mat {
		mat[i] = make([]bool, n)
		reserved[i] = make([]bool, n)
	}
	setFunc := func(r, c int, dark bool) {
		if r >= 0 && r < n && c >= 0 && c < n {
			mat[r][c] = dark
			reserved[r][c] = true
		}
	}

	drawFinder := func(r0, c0 int) {
		for dr := -1; dr <= 7; dr++ {
			for dc := -1; dc <= 7; dc++ {
				dark := false
				if dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 {
					edge := dr == 0 || dr == 6 || dc == 0 || dc == 6
					center := dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
					dark = edge || center
				}
				setFunc(r0+dr, c0+dc, dark)
			}
		}
	}
	drawFinder(0, 0)
	drawFinder(0, n-7)
	drawFinder(n-7, 0)

	// Timing patterns
	for i := 8; i < n-8; i++ {
		dark := i%2 == 0
		setFunc(6, i, dark)
		setFunc(i, 6, dark)
	}

	// Alignment patterns
	for _, r := range spec.alignCenters {
		for _, c := range spec.alignCenters {
			if (r == 6 && c == 6) || (r == 6 && c == n-7) || (r == n-7 && c == 6) {
				continue
			}
			for dr := -2; dr <= 2; dr++ {
				for dc := -2; dc <= 2; dc++ {
					dark := dr == -2 || dr == 2 || dc == -2 || dc == 2 || (dr == 0 && dc == 0)
					setFunc(r+dr, c+dc, dark)
				}
			}
		}
	}

	// Reserve format info & dark module
	setFunc(n-8, 8, true)
	for i := 0; i <= 8; i++ {
		if i != 6 {
			reserved[8][i] = true
			reserved[i][8] = true
		}
	}
	for i := 0; i < 8; i++ {
		reserved[8][n-1-i] = true
		reserved[n-1-i][8] = true
	}

	// Place data bits in zig-zag columns with mask 0: (r+c)%2==0
	bitIdx := 0
	totalBits := len(codewords) * 8
	up := true
	for col := n - 1; col >= 1; col -= 2 {
		if col == 6 {
			col--
		}
		for step := 0; step < n; step++ {
			r := step
			if up {
				r = n - 1 - step
			}
			for dc := 0; dc < 2; dc++ {
				c := col - dc
				if reserved[r][c] {
					continue
				}
				dark := false
				if bitIdx < totalBits {
					dark = ((codewords[bitIdx/8] >> uint(7-bitIdx%8)) & 1) == 1
					bitIdx++
				}
				if (r+c)%2 == 0 {
					dark = !dark
				}
				mat[r][c] = dark
			}
		}
		up = !up
	}

	// Format info for EC level L (01) + mask 0 (000) -> BCH + XOR 0x5412 = 0x77C4
	const fmtBits = 0x77C4
	for i := 0; i <= 5; i++ {
		mat[8][i] = ((fmtBits >> uint(14-i)) & 1) == 1
	}
	mat[8][7] = ((fmtBits >> 8) & 1) == 1
	mat[8][8] = ((fmtBits >> 7) & 1) == 1
	mat[7][8] = ((fmtBits >> 6) & 1) == 1
	for i := 0; i <= 5; i++ {
		mat[5-i][8] = ((fmtBits >> uint(5-i)) & 1) == 1
	}
	for i := 0; i < 8; i++ {
		mat[n-1-i][8] = ((fmtBits >> uint(14-i)) & 1) == 1
	}
	for i := 0; i < 8; i++ {
		mat[8][n-8+i] = ((fmtBits >> uint(7-i)) & 1) == 1
	}

	_ = fmt.Sprintf // keep import minimal
	return mat, true
}

var (
	gfExp [512]byte
	gfLog [256]int
)

func init() {
	x := 1
	for i := 0; i < 255; i++ {
		gfExp[i] = byte(x)
		gfLog[x] = i
		x <<= 1
		if x&0x100 != 0 {
			x ^= 0x11d
		}
	}
	for i := 255; i < 512; i++ {
		gfExp[i] = gfExp[i-255]
	}
}

func gfMul(a, b byte) byte {
	if a == 0 || b == 0 {
		return 0
	}
	return gfExp[gfLog[a]+gfLog[b]]
}

func rsGeneratorPoly(degree int) []byte {
	g := []byte{1}
	for i := 0; i < degree; i++ {
		next := make([]byte, len(g)+1)
		factor := gfExp[i]
		for j, coef := range g {
			next[j] ^= coef
			next[j+1] ^= gfMul(coef, factor)
		}
		g = next
	}
	return g
}

func rsEncode(data []byte, ecLen int) []byte {
	gen := rsGeneratorPoly(ecLen)
	rem := make([]byte, ecLen)
	for _, b := range data {
		factor := b ^ rem[0]
		copy(rem, rem[1:])
		rem[ecLen-1] = 0
		if factor != 0 {
			for i := 0; i < ecLen; i++ {
				rem[i] ^= gfMul(gen[i+1], factor)
			}
		}
	}
	return rem
}
