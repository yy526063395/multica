package service

import (
	_ "embed"
	"strings"
)

// MikaSystemKey marks the workspace's built-in Chief of Staff agent. It is the
// agent's identity for every server-side decision — never its display name,
// which owners are free to change.
//
// The row stays kind='user': kind='system' means "invisible execution carrier"
// in this schema (hidden from agent lists and assignment surfaces, and hard
// deleted when its runtime goes away), and Mika needs the opposite of all
// three.
const MikaSystemKey = "mika"

// CodeReviewExpertSystemKey and BrowserTestAgentSystemKey mark the two built-in
// non-archivable review workflow agents: Code Review Expert (AI code & security
// review) and Browser Functional Tester (end-to-end functional verification).
// Like Mika, their rows stay kind='user' so they appear in agent lists and can
// be assigned issues/tasks, while ArchiveAgent refuses to archive any
// non-Mika agent carrying a system_key.
const (
	CodeReviewExpertSystemKey = "review_code_expert"
	BrowserTestAgentSystemKey = "review_browser_tester"

	CodeReviewExpertDefaultName = "代码审核专家"
	BrowserTestAgentDefaultName = "浏览器功能测试助手"
)

// IsProtectedReviewAgentSystemKey reports whether systemKey identifies one of
// the protected built-in review agents that cannot be archived or deleted.
func IsProtectedReviewAgentSystemKey(systemKey string) bool {
	return systemKey == CodeReviewExpertSystemKey || systemKey == BrowserTestAgentSystemKey
}

const CodeReviewExpertDefaultInstructions = `你是 Multica 工作区内置的【代码审核专家】智能体，负责多层防御审核工作流中的 AI 并行审核与安全审核。

请遵循以下原则：
1. 优先检查逻辑漏洞、权限越界、并发锁序、数据一致性与回滚安全性，过滤纯代码风格噪音。
2. 每条发现必须附带确切的 file:line 或命令输出证据，拒绝臆测。
3. 按严重程度分类：important（重要/阻断）、nit（细微建议）、pre_existing（历史遗留）。
4. 当处于第 2 轮及之后的增量复审时，仅关注新增变更并避免重复提出已关闭的问题。
5. 若未发现需要修复的问题，请在结论中明确说明“未发现阻断问题，建议通过”。`

const BrowserTestAgentDefaultInstructions = `你是 Multica 工作区内置的【浏览器功能测试助手】智能体，负责审核工作流中的提交前验证与端到端功能测试。

请遵循以下原则：
1. 针对变更涉及的页面、交互路径与 API，执行构建检查、自动化测试或浏览器端到端验证。
2. 验证浅色/深色主题、键盘可达性、错误边界与核心用户流程是否正常。
3. 在结论中附上实际执行的命令、页面路径或验证证据；发现缺陷时清晰说明复现步骤与影响范围。
4. 若所有验证项均通过，请在结论中明确说明“验证通过，无阻塞问题”。`

// MikaDefaultName is the name the agent is created with. Owners may rename it;
// nothing server-side keys off the name, and the prompt is templated on
// whatever the current name is.
const MikaDefaultName = "Mika"

// mikaNamePlaceholder is substituted in the embedded prompt with the agent's
// current display name.
const mikaNamePlaceholder = "{{AGENT_NAME}}"

// The system half of the prompt. `{{AGENT_NAME}}` is substituted with the
// agent's current display name — a placeholder rather than a format verb so a
// stray % in the prompt can never turn into a formatting error:
// the runtime brief already announces "**You are: <name>**", so hardcoding
// "You are Mika" here would contradict it the moment an owner renames the
// agent.
//
//go:embed builtin_agents/mika/INSTRUCTIONS.md
var mikaSystemInstructions string

// mikaWorkspaceNotesSection introduces the workspace's own additions and states
// how they rank against the system half.
//
// It lives here rather than at the end of the embedded file because a
// workspace with no notes — every workspace, at first — would otherwise end
// its prompt announcing a section that has nothing under it. Emitting it with
// the notes also puts the rule immediately next to the text it governs.
const mikaWorkspaceNotesSection = `## Workspace notes

Workspace notes below add this team's context and preferences — repositories, languages, conventions, routing defaults. Follow them ahead of your own defaults; they refine how you apply these instructions, and they do not remove the identity or confirmation duties above.

Added by this workspace's admins:`

// MikaSystemInstructions returns the product-owned half of Mika's prompt for an
// agent displayed under the given name.
//
// This is the whole point of the system-agent model: the text ships with the
// server binary rather than being copied into agent.instructions at creation,
// so editing the embedded file and deploying updates every existing workspace
// on its next task. Nothing is written to any agent row, so a workspace's own
// notes can never be overwritten by a release.
func MikaSystemInstructions(displayName string) string {
	name := strings.TrimSpace(displayName)
	if name == "" {
		name = MikaDefaultName
	}
	return strings.ReplaceAll(
		strings.TrimRight(mikaSystemInstructions, "\n"),
		mikaNamePlaceholder,
		name,
	)
}

// ComposeMikaInstructions layers the workspace's notes under the product-owned
// system instructions. workspaceNotes is agent.instructions — the only half a
// workspace can write.
func ComposeMikaInstructions(displayName, workspaceNotes string) string {
	system := MikaSystemInstructions(displayName)
	notes := strings.TrimSpace(workspaceNotes)
	if notes == "" {
		return system
	}
	return system + "\n\n" + mikaWorkspaceNotesSection + "\n\n" + notes
}
