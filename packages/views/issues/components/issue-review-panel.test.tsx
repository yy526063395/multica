import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createSeedReviewItems,
  createSeedWorkflows,
  type IssueReviewsData,
} from "@multica/core/reviews";
import { renderWithI18n } from "../../test/i18n";
import {
  IssueHeaderReviewButton,
  IssueHeaderReviewProgressButton,
  IssueReviewProgressPanel,
} from "./issue-review-panel";

const mockGetReviewsByIssue = vi.fn();
const mockStartReviewForIssue = vi.fn();
const mockApproveReviewItem = vi.fn();

vi.mock("@multica/core/paths", () => ({
  useWorkspacePaths: () => ({
    issueDetail: (ref: string) => `/acme/issues/${ref}`,
  }),
}));

vi.mock("@multica/core/issues/canonical-id", () => ({
  useIssueRouteRef: (_wsId: string, issueId: string) => issueId,
}));

vi.mock("../../navigation", () => ({
  AppLink: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={href} className={className}>{children}</a>
  ),
}));

vi.mock("@multica/core/api", () => ({
  api: {
    getReviewsByIssue: (...args: unknown[]) => mockGetReviewsByIssue(...args),
    startReviewForIssue: (...args: unknown[]) => mockStartReviewForIssue(...args),
    approveReviewItem: (...args: unknown[]) => mockApproveReviewItem(...args),
  },
}));

function makeIssueReviewsFixture(): IssueReviewsData {
  const wf = createSeedWorkflows()[0]!;
  const item = {
    ...createSeedReviewItems()[0]!,
    sourceIssueId: "issue-1",
    aiReviewIssueId: "issue-ai-1",
    testIssueId: "issue-test-1",
  };
  return {
    workflow: wf,
    items: [item],
    builtinAgents: {
      codeReviewExpert: {
        id: "agent-code",
        name: "代码审核专家",
        systemKey: "review_code_expert",
        status: "idle",
        protected: true,
      },
      browserTester: {
        id: "agent-browser",
        name: "浏览器功能测试助手",
        systemKey: "review_browser_tester",
        status: "idle",
        protected: true,
      },
    },
  };
}

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderWithI18n(
    <QueryClientProvider client={qc}>{ui}</QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  const fixture = makeIssueReviewsFixture();
  mockGetReviewsByIssue.mockResolvedValue(fixture);
  mockStartReviewForIssue.mockResolvedValue(fixture.items[0]);
  mockApproveReviewItem.mockResolvedValue(fixture.items[0]);
});

describe("IssueHeaderReviewButton & IssueReviewProgressPanel", () => {
  it("triggers automated review creation from the completed issue header button", async () => {
    renderWithQuery(
      <IssueHeaderReviewButton wsId="ws-1" issueId="issue-1" />,
    );

    const btn = screen.getByRole("button", {
      name: /Create automated review task/i,
    });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(mockStartReviewForIssue).toHaveBeenCalledWith("issue-1");
    });
  });

  it("renders live review progress, protected built-in agents, linked tasks, and human approval inside the issue chat area", async () => {
    renderWithQuery(
      <IssueReviewProgressPanel
        wsId="ws-1"
        issueId="issue-1"
        currentUserName="Alice"
      />,
    );

    expect(await screen.findByText("Review Progress")).toBeInTheDocument();
    expect(screen.getByText("代码审核专家")).toBeInTheDocument();
    expect(screen.getByText("浏览器功能测试助手")).toBeInTheDocument();
    expect(screen.getByText("Code Review Issue")).toBeInTheDocument();
    expect(screen.getByText("Browser Test Issue")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Approve Revision" }));
    await waitFor(() => {
      expect(mockApproveReviewItem).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ approver_name: "Alice" }),
      );
    });
  });

  it("renders a launch prompt card when an issue is pending_review with no review run yet", async () => {
    mockGetReviewsByIssue.mockResolvedValueOnce({
      workflow: createSeedWorkflows()[0]!,
      items: [],
      builtinAgents: makeIssueReviewsFixture().builtinAgents,
    });

    renderWithQuery(
      <IssueReviewProgressPanel
        wsId="ws-1"
        issueId="issue-5"
        issueStatus="pending_review"
      />,
    );

    expect(
      await screen.findByText("Pending Review - Ready to start automated review"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Start AI Review & Browser Test" }),
    );
    await waitFor(() => {
      expect(mockStartReviewForIssue).toHaveBeenCalledWith("issue-5");
    });
  });

  it("renders header review progress toggle and switches rounds to inspect per-round findings", async () => {
    const fixture = makeIssueReviewsFixture();
    const baseItem = fixture.items[0]!;
    const findingR1 = {
      ...baseItem.findings[0]!,
      id: "finding-r1",
      title: "Round 1 issue",
      roundFound: 1,
    };
    const findingR2 = {
      ...baseItem.findings[0]!,
      id: "finding-r2",
      title: "Round 2 issue",
      roundFound: 2,
    };
    mockGetReviewsByIssue.mockResolvedValue({
      ...fixture,
      items: [
        {
          ...baseItem,
          round: 2,
          revision: 2,
          findings: [findingR1, findingR2],
        },
      ],
    });

    const onToggle = vi.fn();
    renderWithQuery(
      <>
        <IssueHeaderReviewProgressButton
          wsId="ws-1"
          issueId="issue-1"
          issueStatus="in_review"
          active={false}
          onToggle={onToggle}
        />
        <IssueReviewProgressPanel
          wsId="ws-1"
          issueId="issue-1"
          issueStatus="in_review"
        />
      </>,
    );

    const toggleBtn = await screen.findByTestId("issue-header-review-progress-btn");
    fireEvent.click(toggleBtn);
    expect(onToggle).toHaveBeenCalledTimes(1);

    // Defaults to latest round (Round 2)
    expect(await screen.findByText("Round 2 issue")).toBeInTheDocument();
    expect(screen.queryByText("Round 1 issue")).not.toBeInTheDocument();

    // Switch to Round 1
    fireEvent.click(screen.getByRole("tab", { name: /Round 1|第 1 轮/ }));
    expect(await screen.findByText("Round 1 issue")).toBeInTheDocument();
    expect(screen.queryByText("Round 2 issue")).not.toBeInTheDocument();
  });
});
