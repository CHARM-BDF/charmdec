import { EventEmitter } from "node:events";

export interface WorkspaceChangeEvent {
  workspaceId: string;
  reason: string;
  timestamp: string;
}

/**
 * In-process pub/sub bus broadcasting live workspace changes (from MCP agent
 * calls, script runs, or UI actions) to all connected browser SSE clients.
 */
export class WorkspaceEventBus {
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  emitChange(workspaceId: string, reason: string): void {
    const ev: WorkspaceChangeEvent = {
      workspaceId,
      reason,
      timestamp: new Date().toISOString(),
    };
    this.emitter.emit(`ws:${workspaceId}`, ev);
    this.emitter.emit("global", ev);
  }

  subscribeWorkspace(
    workspaceId: string,
    listener: (ev: WorkspaceChangeEvent) => void
  ): () => void {
    const channel = `ws:${workspaceId}`;
    this.emitter.on(channel, listener);
    return () => this.emitter.off(channel, listener);
  }

  subscribeGlobal(listener: (ev: WorkspaceChangeEvent) => void): () => void {
    this.emitter.on("global", listener);
    return () => this.emitter.off("global", listener);
  }
}
