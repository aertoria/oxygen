/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomUUID } from 'crypto';
import { mkdir, readFile, writeFile, readdir } from 'fs/promises';
import { join } from 'path';
import { homedir } from 'os';
import { ConversationMessage } from './context.js';
import { WorkspaceContext } from './protocol.js';

// ─── Session Manager ────────────────────────────────────────────────────────────
//
// Each agent conversation is a "session" with a UUID. Sessions persist to disk
// as JSON files so they can be resumed across IDE restarts.
//
// Follows the Claude Code / Codex pattern:
//   - UUID-based session identity
//   - Full conversation + tool I/O stored
//   - Sessions tied to a workspace path
//

export interface AgentSession {
	id: string;
	workspacePath: string;
	messages: ConversationMessage[];
	createdAt: number;
	updatedAt: number;
	context?: WorkspaceContext;
	cancelled: boolean;
}

// ─── Storage Path ───────────────────────────────────────────────────────────────

const SESSIONS_DIR = join(homedir(), '.oxygen-coding-agent', 'sessions');

async function ensureSessionsDir(): Promise<void> {
	await mkdir(SESSIONS_DIR, { recursive: true });
}

function sessionFilePath(sessionId: string): string {
	return join(SESSIONS_DIR, `${sessionId}.json`);
}

// ─── Session Manager Class ──────────────────────────────────────────────────────

export class SessionManager {
	/** In-memory cache of active sessions */
	private readonly active = new Map<string, AgentSession>();

	/** Create a new session */
	create(workspacePath: string, context?: WorkspaceContext): AgentSession {
		const session: AgentSession = {
			id: randomUUID(),
			workspacePath,
			messages: [],
			createdAt: Date.now(),
			updatedAt: Date.now(),
			context,
			cancelled: false,
		};

		this.active.set(session.id, session);
		return session;
	}

	/** Get an active session by ID */
	get(sessionId: string): AgentSession | undefined {
		return this.active.get(sessionId);
	}

	/** Load a session from disk if not already in memory */
	async load(sessionId: string): Promise<AgentSession | undefined> {
		const cached = this.active.get(sessionId);
		if (cached) {
			return cached;
		}

		try {
			await ensureSessionsDir();
			const data = await readFile(sessionFilePath(sessionId), 'utf-8');
			const session = JSON.parse(data) as AgentSession;
			this.active.set(session.id, session);
			return session;
		} catch {
			return undefined;
		}
	}

	/** Persist a session to disk */
	async save(sessionId: string): Promise<void> {
		const session = this.active.get(sessionId);
		if (!session) {
			return;
		}

		session.updatedAt = Date.now();

		try {
			await ensureSessionsDir();
			await writeFile(sessionFilePath(sessionId), JSON.stringify(session, null, 2), 'utf-8');
		} catch (err) {
			console.error(`Failed to save session ${sessionId}:`, err);
		}
	}

	/** Mark a session as cancelled (stops the agentic loop) */
	cancel(sessionId: string): void {
		const session = this.active.get(sessionId);
		if (session) {
			session.cancelled = true;
		}
	}

	/** Add a message to a session's history */
	addMessage(sessionId: string, message: ConversationMessage): void {
		const session = this.active.get(sessionId);
		if (session) {
			session.messages.push(message);
			session.updatedAt = Date.now();
		}
	}

	/** List recent sessions (from disk) */
	async listRecent(limit = 20): Promise<Array<{ id: string; workspacePath: string; updatedAt: number }>> {
		try {
			await ensureSessionsDir();
			const files = await readdir(SESSIONS_DIR);
			const sessions: Array<{ id: string; workspacePath: string; updatedAt: number }> = [];

			for (const file of files) {
				if (!file.endsWith('.json')) {
					continue;
				}

				try {
					const data = await readFile(join(SESSIONS_DIR, file), 'utf-8');
					const session = JSON.parse(data) as AgentSession;
					sessions.push({
						id: session.id,
						workspacePath: session.workspacePath,
						updatedAt: session.updatedAt,
					});
				} catch {
					continue;
				}
			}

			return sessions
				.sort((a, b) => b.updatedAt - a.updatedAt)
				.slice(0, limit);
		} catch {
			return [];
		}
	}

	/** Remove a session from memory (does not delete from disk) */
	unload(sessionId: string): void {
		this.active.delete(sessionId);
	}
}
