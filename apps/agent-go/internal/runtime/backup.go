package runtime

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"golang.org/x/crypto/scrypt"
	_ "modernc.org/sqlite"
)

var (
	backupMagic = []byte("MSHBK1")
	backupNamePattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$`)
)

const (
	backupSaltBytes = 16
	backupNonceBytes = 12
	backupTagBytes = 16
	backupHeaderBytes = 6 + backupSaltBytes + backupNonceBytes + backupTagBytes
	backupMaxBytes = 25 * 1024 * 1024
	backupMaxFiles = 500
)

type backupPayload struct {
	Engine string `json:"engine"`
	ArchiveName string `json:"archiveName"`
	TargetPath string `json:"targetPath"`
	EncryptionKey string `json:"encryptionKey"`
	LogicalDumpBase64 string `json:"logicalDumpBase64"`
	ArchiveNames []string `json:"archiveNames"`
	ExpectedChecksumSha256 string `json:"expectedChecksumSha256"`
}

func parseBackupPayload(raw string) (backupPayload, error) {
	var payload backupPayload
	if strings.TrimSpace(raw) == "" {
		return payload, nil
	}
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		return payload, errors.New("invalid-backup-payload")
	}
	return payload, nil
}

func backupEncryptionKey(explicit string) string {
	for _, candidate := range []string{explicit, os.Getenv("MYSHELL_BACKUP_KEY"), os.Getenv("MYSHELL_VAULT_KEY")} {
		if len(strings.TrimSpace(candidate)) >= 16 {
			return strings.TrimSpace(candidate)
		}
	}
	return ""
}

func backupRootDirectory() (string, error) {
	root := strings.TrimSpace(os.Getenv("MYSHELL_BACKUP_DIR"))
	if root == "" {
		cwd, err := os.Getwd()
		if err != nil { return "", err }
		root = filepath.Join(cwd, "data", "backups")
	}
	if err := os.MkdirAll(root, 0o700); err != nil { return "", err }
	if err := os.Chmod(root, 0o700); err != nil { return "", err }
	real, err := filepath.EvalSymlinks(root)
	if err != nil { return "", err }
	return filepath.Abs(real)
}

func safeBackupArchivePath(root, name string) (string, error) {
	name = strings.TrimSpace(name)
	if !backupNamePattern.MatchString(name) || strings.Contains(name, "..") || filepath.Base(name) != name {
		return "", errors.New("invalid-backup-archive-name")
	}
	target := filepath.Join(root, name)
	if info, err := os.Lstat(target); err == nil && info.Mode()&os.ModeSymlink != 0 {
		return "", errors.New("backup-archive-symlink-blocked")
	}
	rel, err := filepath.Rel(root, target)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		return "", errors.New("backup-archive-path-escape-blocked")
	}
	return target, nil
}

func buildBackupTar(entries []struct{name string; data []byte}) ([]byte, error) {
	var buf bytes.Buffer
	writer := tar.NewWriter(&buf)
	for _, entry := range entries {
		header := &tar.Header{Name: filepath.ToSlash(entry.name), Mode: 0o600, Size: int64(len(entry.data)), ModTime: time.Now().UTC(), Typeflag: tar.TypeReg, Format: tar.FormatPAX}
		if err := writer.WriteHeader(header); err != nil { return nil, err }
		if _, err := writer.Write(entry.data); err != nil { return nil, err }
	}
	if err := writer.Close(); err != nil { return nil, err }
	return buf.Bytes(), nil
}

func collectBackupFiles(source string) ([]struct{name string; data []byte}, error) {
	info, err := os.Stat(source)
	if err != nil { return nil, err }
	base := filepath.Dir(source)
	if info.IsDir() { base = filepath.Dir(source) }
	entries := make([]struct{name string; data []byte}, 0)
	total := int64(0)
	err = filepath.WalkDir(source, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil { return walkErr }
		if entry.Type()&os.ModeSymlink != 0 { return nil }
		if entry.IsDir() {
			if path != source {
				name := entry.Name()
				if name == ".git" || name == "node_modules" || name == ".cache" { return filepath.SkipDir }
			}
			return nil
		}
		fileInfo, err := entry.Info()
		if err != nil { return err }
		if !fileInfo.Mode().IsRegular() { return nil }
		if fileInfo.Size() < 0 || fileInfo.Size() > backupMaxBytes { return errors.New("backup-size-limit-exceeded") }
		if len(entries) >= backupMaxFiles { return errors.New("backup-file-count-limit-exceeded") }
		total += fileInfo.Size()
		if total > backupMaxBytes { return errors.New("backup-size-limit-exceeded") }
		data, err := os.ReadFile(path)
		if err != nil { return err }
		rel, err := filepath.Rel(base, path)
		if err != nil { return err }
		entries = append(entries, struct{name string; data []byte}{name: rel, data: data})
		return nil
	})
	return entries, err
}

func compressBackupArchive(plain []byte) ([]byte, error) {
	var buf bytes.Buffer
	writer, err := gzip.NewWriterLevel(&buf, gzip.DefaultCompression)
	if err != nil { return nil, err }
	if _, err := writer.Write(plain); err != nil { return nil, err }
	if err := writer.Close(); err != nil { return nil, err }
	return buf.Bytes(), nil
}

func encryptBackupArchive(compressed []byte, password string) ([]byte, error) {
	salt := make([]byte, backupSaltBytes)
	nonce := make([]byte, backupNonceBytes)
	if _, err := rand.Read(salt); err != nil { return nil, err }
	if _, err := rand.Read(nonce); err != nil { return nil, err }
	key, err := scrypt.Key([]byte(password), salt, 1<<14, 8, 1, 32)
	if err != nil { return nil, err }
	block, err := aes.NewCipher(key)
	if err != nil { return nil, err }
	gcm, err := cipher.NewGCM(block)
	if err != nil { return nil, err }
	aad := make([]byte, 0, len(backupMagic)+backupSaltBytes+backupNonceBytes)
	aad = append(aad, backupMagic...)
	aad = append(aad, salt...)
	aad = append(aad, nonce...)
	sealed := gcm.Seal(nil, nonce, compressed, aad)
	ciphertext := sealed[:len(sealed)-backupTagBytes]
	tag := sealed[len(sealed)-backupTagBytes:]
	out := make([]byte, 0, backupHeaderBytes+len(ciphertext))
	out = append(out, aad...)
	out = append(out, tag...)
	out = append(out, ciphertext...)
	return out, nil
}

func decryptBackupArchive(encrypted []byte, password string) ([]byte, error) {
	if len(encrypted) < backupHeaderBytes {
		return nil, errors.New("corrupt-archive-header")
	}
	if !bytes.Equal(encrypted[:len(backupMagic)], backupMagic) {
		return nil, errors.New("invalid-archive-magic")
	}
	if len(password) < 16 {
		return nil, errors.New("missing-backup-encryption-key")
	}
	saltStart := len(backupMagic)
	nonceStart := saltStart + backupSaltBytes
	tagStart := nonceStart + backupNonceBytes
	cipherStart := tagStart + backupTagBytes
	headerAAD := encrypted[:tagStart]
	salt := encrypted[saltStart:nonceStart]
	nonce := encrypted[nonceStart:tagStart]
	tag := encrypted[tagStart:cipherStart]
	ciphertext := encrypted[cipherStart:]
	key, err := scrypt.Key([]byte(password), salt, 1<<14, 8, 1, 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	sealed := append(append([]byte(nil), ciphertext...), tag...)
	compressed, err := gcm.Open(nil, nonce, sealed, headerAAD)
	if err != nil {
		// Backward compatibility for legacy MSHBK1 archives written without header AAD.
		compressed, err = gcm.Open(nil, nonce, sealed, nil)
		if err != nil {
			return nil, errors.New("archive-auth-tag-or-key-mismatch")
		}
	}
	reader, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return nil, errors.New("invalid-backup-compression")
	}
	defer reader.Close()
	maxPlain := backupMaxBytes + 1024*1024
	plain, err := io.ReadAll(io.LimitReader(reader, int64(maxPlain)+1))
	if err != nil {
		return nil, errors.New("backup-decompression-failed")
	}
	if len(plain) > maxPlain {
		return nil, errors.New("backup-size-limit-exceeded")
	}
	return plain, nil
}

func createSQLiteSnapshot(ctx context.Context, source, staging string) error {
	dsn := (&url.URL{
		Scheme:   "file",
		Path:     filepath.ToSlash(source),
		RawQuery: "mode=ro",
	}).String()
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	_, err = db.ExecContext(ctx, "VACUUM INTO ?", staging)
	return err
}

func createEncryptedBackup(input ExecutionInput, payload backupPayload) ExecutionOutput {
	engine := strings.ToLower(strings.TrimSpace(payload.Engine))
	if engine == "" { engine = "filesystem" }
	if engine != "filesystem" && engine != "sqlite" && engine != "postgres" && engine != "mysql" {
		return ExecutionOutput{Allowed: false, Reason: "unsupported-backup-engine"}
	}
	key := backupEncryptionKey(payload.EncryptionKey)
	if key == "" { return ExecutionOutput{Allowed: false, Reason: "missing-backup-encryption-key"} }
	root, err := backupRootDirectory()
	if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-root-unavailable"} }
	name := payload.ArchiveName
	if name == "" {
		random := make([]byte, 4)
		if _, err := rand.Read(random); err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-random-failed"} }
		name = fmt.Sprintf("myshell-%s-%s-%s.tar.gz.enc", engine, time.Now().UTC().Format("20060102T150405Z"), hex.EncodeToString(random))
	}
	target, err := safeBackupArchivePath(root, name)
	if err != nil { return ExecutionOutput{Allowed: false, Reason: err.Error()} }

	var plain []byte
	tempPath := ""
	defer func(){ if tempPath != "" { _ = os.Remove(tempPath) } }()
	if payload.LogicalDumpBase64 != "" {
		dump, err := base64.StdEncoding.Strict().DecodeString(payload.LogicalDumpBase64)
		if err != nil || len(dump) > backupMaxBytes { return ExecutionOutput{Allowed: false, Reason: "invalid-logical-dump"} }
		plain, err = buildBackupTar([]struct{name string; data []byte}{{name: engine+"-snapshot.json", data: dump}})
		if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-archive-build-failed"} }
	} else if engine == "filesystem" || engine == "sqlite" {
		sourceRaw := payload.TargetPath
		if sourceRaw == "" { sourceRaw = input.Path }
		source, err := ResolveConfinedPath(sourceRaw, input.Policy.AllowedPaths)
		if err != nil { return ExecutionOutput{Allowed: false, Reason: err.Error()} }
		info, err := os.Stat(source)
		if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-source-not-found"} }
		var entries []struct{name string; data []byte}
		if engine == "sqlite" {
			if !info.Mode().IsRegular() { return ExecutionOutput{Allowed: false, Reason: "sqlite-source-must-be-file"} }
			stageDir := filepath.Join(root, ".staging")
			if err := os.MkdirAll(stageDir, 0o700); err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-staging-failed"} }
			stage, err := os.CreateTemp(stageDir, "sqlite-*.db")
			if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-staging-failed"} }
			tempPath = stage.Name()
			_ = stage.Close()
			_ = os.Remove(tempPath)
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			err = createSQLiteSnapshot(ctx, source, tempPath)
			cancel()
			if err != nil { return ExecutionOutput{Allowed: false, Reason: "sqlite-snapshot-failed"} }
			snapshot, err := os.ReadFile(tempPath)
			if err != nil || len(snapshot) > backupMaxBytes { return ExecutionOutput{Allowed: false, Reason: "backup-size-limit-exceeded"} }
			entries = []struct{name string; data []byte}{{name: filepath.Base(source), data: snapshot}}
		} else {
			entries, err = collectBackupFiles(source)
			if err != nil { return ExecutionOutput{Allowed: false, Reason: err.Error()} }
		}
		plain, err = buildBackupTar(entries)
		if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-archive-build-failed"} }
	} else {
		return ExecutionOutput{Allowed: false, Reason: "logical-dump-required-for-network-db-engine"}
	}
	if len(plain) > backupMaxBytes+1024*1024 { return ExecutionOutput{Allowed: false, Reason: "backup-size-limit-exceeded"} }
	compressed, err := compressBackupArchive(plain)
	if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-compression-failed"} }
	encrypted, err := encryptBackupArchive(compressed, key)
	if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-encryption-failed"} }
	tmp, err := os.CreateTemp(root, ".backup-*.tmp")
	if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-write-failed"} }
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if err := tmp.Chmod(0o600); err != nil { _ = tmp.Close(); return ExecutionOutput{Allowed: false, Reason: "backup-write-failed"} }
	if _, err := tmp.Write(encrypted); err != nil { _ = tmp.Close(); return ExecutionOutput{Allowed: false, Reason: "backup-write-failed"} }
	if err := tmp.Sync(); err != nil { _ = tmp.Close(); return ExecutionOutput{Allowed: false, Reason: "backup-write-failed"} }
	if err := tmp.Close(); err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-write-failed"} }
	if err := os.Rename(tmpName, target); err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-write-failed"} }
	sum := sha256.Sum256(encrypted)
	out, _ := json.Marshal(map[string]any{"ok": true, "engine": engine, "archiveName": name, "archivePath": target, "sizeBytes": len(encrypted), "checksumSha256": hex.EncodeToString(sum[:]), "encrypted": true, "verifiedAt": time.Now().UTC().Format(time.RFC3339Nano)})
	return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})
}

func verifyEncryptedBackup(input ExecutionInput, payload backupPayload) ExecutionOutput {
	root, err := backupRootDirectory()
	if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-root-unavailable"} }
	name := payload.ArchiveName
	if name == "" && input.Path != "" { name = filepath.Base(input.Path) }
	target, err := safeBackupArchivePath(root, name)
	if err != nil { return ExecutionOutput{Allowed: false, Reason: err.Error()} }
	info, err := os.Lstat(target)
	if err != nil || !info.Mode().IsRegular() { return ExecutionOutput{Allowed: false, Reason: "archive-file-not-found"} }
	if info.Size() > backupMaxBytes*2 { return ExecutionOutput{Allowed: false, Reason: "backup-size-limit-exceeded"} }
	encrypted, err := os.ReadFile(target)
	if err != nil { return ExecutionOutput{Allowed: false, Reason: "backup-read-failed"} }
	sum := sha256.Sum256(encrypted)
	actual := hex.EncodeToString(sum[:])
	if payload.ExpectedChecksumSha256 != "" {
		expected, decodeErr := hex.DecodeString(strings.TrimSpace(payload.ExpectedChecksumSha256))
		actualBytes, _ := hex.DecodeString(actual)
		if decodeErr != nil || len(expected) != len(actualBytes) || subtle.ConstantTimeCompare(expected, actualBytes) != 1 {
			return ExecutionOutput{Allowed: false, Reason: "archive-checksum-mismatch"}
		}
	}
	plain, err := decryptBackupArchive(encrypted, backupEncryptionKey(payload.EncryptionKey))
	if err != nil { return ExecutionOutput{Allowed: false, Reason: err.Error()} }
	out, _ := json.Marshal(map[string]any{"ok": true, "verified": true, "checksumValid": true, "decryptionValid": true, "archiveName": name, "sizeBytes": len(encrypted), "decompressedBytes": len(plain), "checksumSha256": actual, "verifiedAt": time.Now().UTC().Format(time.RFC3339Nano)})
	return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})
}

func pruneEncryptedBackups(input ExecutionInput, payload backupPayload) ExecutionOutput {
	root, err := backupRootDirectory()
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: "backup-root-unavailable"}
	}
	names := payload.ArchiveNames
	if len(names) == 0 && input.Path != "" {
		names = []string{filepath.Base(input.Path)}
	}
	removed := make([]string, 0, len(names))
	skipped := make([]string, 0)
	failed := make([]string, 0)
	for _, name := range names {
		target, err := safeBackupArchivePath(root, name)
		if err != nil {
			skipped = append(skipped, name)
			continue
		}
		if err := os.Remove(target); err == nil || os.IsNotExist(err) {
			removed = append(removed, name)
		} else {
			failed = append(failed, name)
		}
	}
	ok := len(failed) == 0 && len(skipped) == 0
	reason := "permitted"
	if !ok {
		reason = "backup-prune-partial"
	}
	out, _ := json.Marshal(map[string]any{
		"pruned":  ok,
		"removed": removed,
		"skipped": skipped,
		"failed":  failed,
	})
	return finalize(ExecutionOutput{Allowed: len(removed) > 0 || ok, Reason: reason, Output: string(out)})
}

func executeEncryptedBackupTool(input ExecutionInput) ExecutionOutput {
	payload, err := parseBackupPayload(input.Content)
	if err != nil { return ExecutionOutput{Allowed: false, Reason: err.Error()} }
	switch input.ToolName {
	case "backup.create":
		return createEncryptedBackup(input, payload)
	case "backup.verify":
		return verifyEncryptedBackup(input, payload)
	case "backup.prune":
		return pruneEncryptedBackups(input, payload)
	default:
		return ExecutionOutput{Allowed: false, Reason: "unsupported-backup-tool"}
	}
}
