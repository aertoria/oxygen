/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { readFile, writeFile } from 'fs/promises';

// ─── Checkpoint System ──────────────────────────────────────────────────────────
//
// Before every file write/edit, snapshot the original content so the user can
// roll back agent changes. Follows the Claude Code pattern: checkpoint before
// every mutation, rewind on demand.
//

interface FileSnapshot {
	filePath: string;
	content: string | null; // null means the file didn't exist
	timestamp: number;
}

export class CheckpointManager {
	/** sessionId → ordered list of snapshots */
	private readonly snapshots = new Map<string, FileSnapshot[]>();

	/** Capture the current content of a file before it is modified */
	async snapshot(sessionId: string, absolutePath: string): Promise<void> {
		let content: string | null;
		try {
			content = await readFile(absolutePath, 'utf-8');
		} catch {
			content = null; // file doesn't exist yet
		}

		const list = this.snapshots.get(sessionId) ?? [];
		list.push({ filePath: absolutePath, content, timestamp: Date.now() });
		this.snapshots.set(sessionId, list);
	}

	/** Roll back all changes made during a session, in reverse order */
	async rollback(sessionId: string): Promise<string[]> {
		const list = this.snapshots.get(sessionId);
		if (!list || list.length === 0) {
			return [];
		}

		const restored: string[] = [];

		// Apply in reverse to handle multiple edits to the same file correctly
		const seen = new Set<string>();
		for (let i = list.length - 1; i >= 0; i--) {
			const snap = list[i];
			if (seen.has(snap.filePath)) {
				continue; // already restored to earliest snapshot
			}
			seen.add(snap.filePath);
		}

		// Now restore each unique file to its earliest snapshot
		const earliest = new Map<string, FileSnapshot>();
		for (const snap of list) {
			if (!earliest.has(snap.filePath)) {
				earliest.set(snap.filePath, snap);
			}
		}

		for (const [filePath, snap] of earliest) {
			try {
				if (snap.content === null) {
					// File didn't exist before — we could delete it, but safer to leave it
					restored.push(`${filePath} (was new, left in place)`);
				} else {
					await writeFile(filePath, snap.content, 'utf-8');
					restored.push(filePath);
				}
			} catch {
				restored.push(`${filePath} (failed to restore)`);
			}
		}

		this.snapshots.delete(sessionId);
		return restored;
	}

	/** Get the list of files that have been checkpointed in a session */
	getCheckpointedFiles(sessionId: string): string[] {
		const list = this.snapshots.get(sessionId) ?? [];
		return [...new Set(list.map(s => s.filePath))];
	}

	/** Clear checkpoints for a session (e.g., after user accepts all changes) */
	clear(sessionId: string): void {
		this.snapshots.delete(sessionId);
	}
}
