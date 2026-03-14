/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { readFile, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import { ToolDefinition, ToolExecutor, ToolExecutionContext, ToolResult } from './types.js';

// ─── Schema ─────────────────────────────────────────────────────────────────────

export const EditToolDefinition: ToolDefinition = {
	name: 'Edit',
	description:
		'Perform a targeted find-and-replace edit in a file. The old_string must match ' +
		'exactly one location in the file (including whitespace and indentation). ' +
		'Returns a unified diff of the change.',
	inputSchema: {
		type: 'object',
		properties: {
			file_path: {
				type: 'string',
				description: 'Path to the file, relative to the workspace root',
			},
			old_string: {
				type: 'string',
				description: 'The exact text to find and replace (must be unique in the file)',
			},
			new_string: {
				type: 'string',
				description: 'The replacement text',
			},
		},
		required: ['file_path', 'old_string', 'new_string'],
	},
	permission: 'required',
};

// ─── Executor ───────────────────────────────────────────────────────────────────

export class EditTool implements ToolExecutor {
	readonly name = 'Edit';

	async execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolResult> {
		const filePath = args.file_path as string;
		const oldString = args.old_string as string;
		const newString = args.new_string as string;

		if (!filePath || typeof oldString !== 'string' || typeof newString !== 'string') {
			return { output: 'Error: file_path, old_string, and new_string are all required', isError: true };
		}

		if (oldString === newString) {
			return { output: 'Error: old_string and new_string are identical (no-op)', isError: true };
		}

		const absolutePath = resolve(join(ctx.workspacePath, filePath));

		if (!absolutePath.startsWith(resolve(ctx.workspacePath))) {
			return { output: 'Error: path escapes workspace boundary', isError: true };
		}

		try {
			const content = await readFile(absolutePath, 'utf-8');

			// Ensure old_string is unique
			const occurrences = countOccurrences(content, oldString);
			if (occurrences === 0) {
				return { output: 'Error: old_string not found in file', isError: true };
			}
			if (occurrences > 1) {
				return {
					output: `Error: old_string found ${occurrences} times — must be unique. Add more surrounding context.`,
					isError: true,
				};
			}

			const newContent = content.replace(oldString, newString);
			await writeFile(absolutePath, newContent, 'utf-8');

			const diff = buildUnifiedDiff(filePath, content, newContent);
			return { output: diff, isError: false };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { output: `Error editing file: ${message}`, isError: true };
		}
	}
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

function countOccurrences(haystack: string, needle: string): number {
	let count = 0;
	let pos = 0;
	while ((pos = haystack.indexOf(needle, pos)) !== -1) {
		count++;
		pos += needle.length;
	}
	return count;
}

function buildUnifiedDiff(filePath: string, oldContent: string, newContent: string): string {
	const oldLines = oldContent.split('\n');
	const newLines = newContent.split('\n');

	const lines: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];

	// Simple diff: find the first and last differing lines
	let firstDiff = 0;
	while (firstDiff < oldLines.length && firstDiff < newLines.length && oldLines[firstDiff] === newLines[firstDiff]) {
		firstDiff++;
	}

	let oldEnd = oldLines.length - 1;
	let newEnd = newLines.length - 1;
	while (oldEnd > firstDiff && newEnd > firstDiff && oldLines[oldEnd] === newLines[newEnd]) {
		oldEnd--;
		newEnd--;
	}

	// Context lines (up to 3 before and after)
	const contextBefore = Math.max(0, firstDiff - 3);
	const contextAfterOld = Math.min(oldLines.length - 1, oldEnd + 3);
	const contextAfterNew = Math.min(newLines.length - 1, newEnd + 3);

	const oldStart = contextBefore + 1;  // 1-indexed
	const oldCount = contextAfterOld - contextBefore + 1;
	const newStart = contextBefore + 1;
	const newCount = contextAfterNew - contextBefore + 1;

	lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);

	// Context before
	for (let i = contextBefore; i < firstDiff; i++) {
		lines.push(` ${oldLines[i]}`);
	}

	// Removed lines
	for (let i = firstDiff; i <= oldEnd; i++) {
		lines.push(`-${oldLines[i]}`);
	}

	// Added lines
	for (let i = firstDiff; i <= newEnd; i++) {
		lines.push(`+${newLines[i]}`);
	}

	// Context after
	for (let i = oldEnd + 1; i <= contextAfterOld; i++) {
		lines.push(` ${oldLines[i]}`);
	}

	return lines.join('\n');
}
