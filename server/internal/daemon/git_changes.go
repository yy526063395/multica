package daemon

import (
	"context"
	"os/exec"
	"strings"
)

// captureGitHead returns the current HEAD commit SHA when dir is inside a git
// repository with at least one commit, or "" otherwise.
func captureGitHead(ctx context.Context, dir string) string {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return ""
	}
	out, err := exec.CommandContext(ctx, "git", "-C", dir, "rev-parse", "--verify", "HEAD").Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// detectNoGitCodeChanges reports true when a task has no code repository
// changes: either dir is empty / not inside a git repository, or dir is a git
// repository with no tracked, staged, untracked, or newly committed file
// modifications relative to startHead.
func detectNoGitCodeChanges(ctx context.Context, dir, startHead, branchName string) bool {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return true
	}
	insideOut, err := exec.CommandContext(ctx, "git", "-C", dir, "rev-parse", "--is-inside-work-tree").Output()
	if err != nil || strings.TrimSpace(string(insideOut)) != "true" {
		return true
	}
	statusOut, err := exec.CommandContext(ctx, "git", "-C", dir, "status", "--porcelain").Output()
	if err != nil || strings.TrimSpace(string(statusOut)) != "" {
		return false
	}
	if startHead != "" {
		headOut, err := exec.CommandContext(ctx, "git", "-C", dir, "rev-parse", "--verify", "HEAD").Output()
		if err != nil {
			return false
		}
		currentHead := strings.TrimSpace(string(headOut))
		if currentHead != startHead {
			diffOut, err := exec.CommandContext(ctx, "git", "-C", dir, "diff", "--name-only", startHead, currentHead).Output()
			if err != nil || strings.TrimSpace(string(diffOut)) != "" {
				return false
			}
		}
		return true
	}
	// If we could not record startHead and a branch was delivered, stay conservative.
	if strings.TrimSpace(branchName) != "" {
		return false
	}
	return true
}
