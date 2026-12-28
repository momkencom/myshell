import { beforeEach, describe, expect, it, vi } from "vitest";

const { executeApprovedRemoteMcpToolMock } = vi.hoisted(() => ({
  executeApprovedRemoteMcpToolMock: vi.fn(),
}));
vi.mock("../mcp/mcp-registry.service.js", () => ({
  executeApprovedRemoteMcpTool: executeApprovedRemoteMcpToolMock,
}));

import { BadRequestException } from "@nestjs/common";
import type { MyShellStore } from "../store/myshell.store.js";
import { ApprovalsController } from "./approvals.controller.js";

const remoteApproval = {
  id: "apr-remote-1",
  createdAt: new Date().toISOString(),
  deviceId: "device-1",
  deviceName: "Linked device",
  toolName: "remote_mcp.server.tool.v2",
  risk: "write" as const,
  requestedBy: "mcp-client",
  status: "approved" as const,
  reason: "Remote MCP approval",
  payload: {
    source: "remote_mcp" as const,
    remoteMcpServerId: "server-1",
    remoteMcpToolId: "tool-1",
    remoteMcpToolVersion: "2",
    remoteMcpArguments: { value: "approved value" },
  },
};

function createStore(approval = remoteApproval) {
  return {
    resolveApproval: vi.fn(async () => ({ approval })),
    getDecryptedVaultSecret: vi.fn(async () => undefined),
    getDecryptedVaultSecretByPath: vi.fn(async () => undefined),
  } as unknown as MyShellStore;
}

describe("ApprovalsController remote MCP approval dispatch", () => {
  beforeEach(() => executeApprovedRemoteMcpToolMock.mockReset());

  it("executes the exact approved upstream tool and payload after owner approval", async () => {
    executeApprovedRemoteMcpToolMock.mockResolvedValue({ executionId: "exec-1", tool: "update_record" });
    const store = createStore();
    const controller = new ApprovalsController(store);

    const result = await controller.approve("owner-1", "apr-remote-1", { duration: "once" });

    expect(store.resolveApproval).toHaveBeenCalledWith("owner-1", "apr-remote-1", "approved", "once", undefined);
    expect(executeApprovedRemoteMcpToolMock).toHaveBeenCalledWith(
      "owner-1", "server-1", "tool-1", "2", "write", { value: "approved value" }, expect.any(Function),
    );
    expect("remoteMcpExecution" in result && result.remoteMcpExecution).toEqual({ executionId: "exec-1", tool: "update_record" });
  });

  it("passes commandPattern to store when provided", async () => {
    executeApprovedRemoteMcpToolMock.mockResolvedValue({ executionId: "exec-2", tool: "update_record" });
    const store = createStore();
    const controller = new ApprovalsController(store);

    await controller.approve("owner-1", "apr-remote-1", { duration: "for_1h", commandPattern: "sudo systemctl *" });

    expect(store.resolveApproval).toHaveBeenCalledWith(
      "owner-1", "apr-remote-1", "approved", "for_1h", "sudo systemctl *",
    );
  });

  it("fails closed when a remote approval lacks its schema-version binding", async () => {
    const invalid = { ...remoteApproval, payload: { ...remoteApproval.payload, remoteMcpToolVersion: undefined } };
    const controller = new ApprovalsController(createStore(invalid as never));

    await expect(controller.approve("owner-1", "apr-remote-1", { duration: "once" })).rejects.toBeInstanceOf(BadRequestException);
    expect(executeApprovedRemoteMcpToolMock).not.toHaveBeenCalled();
  });
});
