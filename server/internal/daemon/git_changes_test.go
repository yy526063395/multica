package daemon

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func runGitTestCmd(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
	}
}

func TestDetectNoGitCodeChanges(t *testing.T) {
	ctx := context.Background()

	t.Run("empty or non-git directory returns true", func(t *testing.T) {
		if !detectNoGitCodeChanges(ctx, "", "", "") {
			t.Fatal("expected true for empty directory")
		}
		dir := t.TempDir()
		if !detectNoGitCodeChanges(ctx, dir, "", "") {
			t.Fatal("expected true for non-git directory")
		}
	})

	t.Run("clean git repo with no changes returns true", func(t *testing.T) {
		dir := t.TempDir()
		runGitTestCmd(t, dir, "init")
		runGitTestCmd(t, dir, "config", "user.email", "test@example.com")
		runGitTestCmd(t, dir, "config", "user.name", "Test")
		if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte("hello\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		runGitTestCmd(t, dir, "add", ".")
		runGitTestCmd(t, dir, "commit", "-m", "init")

		head := captureGitHead(ctx, dir)
		if head == "" {
			t.Fatal("expected non-empty HEAD")
		}
		if !detectNoGitCodeChanges(ctx, dir, head, "") {
			t.Fatal("expected true for clean git repo with unchanged HEAD")
		}
	})

	t.Run("dirty git repo returns false", func(t *testing.T) {
		dir := t.TempDir()
		runGitTestCmd(t, dir, "init")
		runGitTestCmd(t, dir, "config", "user.email", "test@example.com")
		runGitTestCmd(t, dir, "config", "user.name", "Test")
		if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		runGitTestCmd(t, dir, "add", ".")
		runGitTestCmd(t, dir, "commit", "-m", "init")
		head := captureGitHead(ctx, dir)

		if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("two\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		if detectNoGitCodeChanges(ctx, dir, head, "") {
			t.Fatal("expected false for dirty git repo")
		}
	})

	t.Run("git repo with new commit returns false", func(t *testing.T) {
		dir := t.TempDir()
		runGitTestCmd(t, dir, "init")
		runGitTestCmd(t, dir, "config", "user.email", "test@example.com")
		runGitTestCmd(t, dir, "config", "user.name", "Test")
		if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		runGitTestCmd(t, dir, "add", ".")
		runGitTestCmd(t, dir, "commit", "-m", "init")
		head := captureGitHead(ctx, dir)

		if err := os.WriteFile(filepath.Join(dir, "b.txt"), []byte("new\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		runGitTestCmd(t, dir, "add", ".")
		runGitTestCmd(t, dir, "commit", "-m", "change")
		if detectNoGitCodeChanges(ctx, dir, head, "feat/test") {
			t.Fatal("expected false when a new commit changed files")
		}
	})
}
