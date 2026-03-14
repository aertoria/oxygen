/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { readFile } from 'fs/promises';
import { join, resolve } from 'path';
import { ToolDefinition, ToolExecutor, ToolExecutionContext, ToolResult } from './types.js';

// ─── Schema ─────────────────────────────────────────────────────────────────────

export const ReadToolDefinition: ToolDefinition = {
	name: 'Read',
	description:
		'Read the contents of a file. Returns the file text with 1-indexed line numbers. ' +
		'Use offset and limit to read a specific range of lines from large files.',
	inputSchema: {
		type: 'object',
		properties: {
			file_path: {
				type: 'string',
				description: 'Path to the file, relative to the workspace root',
			},
			offset: {
				type: 'integer',
				description: 'Optional 1-indexed line number to start reading from',
			},
			limit: {
				type: 'integer',
				description: 'Optional number of lines to read',
			},
		},
		required: ['file_path'],
	},
	permission: 'none',
};

// ─── Executor ───────────────────────────────────────────────────────────────────

export class ReadTool implements ToolExecutor {
	readonly name = 'Read';

	async execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolResult> {
		const filePath = args.file_path as string;
		if (!filePath) {
			return { output: 'Error: file_path is required', isError: true };
		}

		const absolutePath = resolve(join(ctx.workspacePath, filePath));

		// Security: ensure the resolved path is inside the workspace
		if (!absolutePath.startsWith(resolve(ctx.workspacePath))) {
			return { output: 'Error: path escapes workspace boundary', isError: true };
		}

		try {
			const content = await readFile(absolutePath, 'utf-8');
			const lines = content.split('\n');

			const offset = typeof args.offset === 'number' ? Math.max(1, args.offset) : 1;
			const limit = typeof args.limit === 'number' ? args.limit : lines.length;

			const slice = lines.slice(offset - 1, offset - 1 + limit);
			const numbered = slice.map((line, i) => `${offset + i}\t${line}`).join('\n');

			return { output: numbered, isError: false };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { output: `Error reading file: ${message}`, isError: true };
		}
	}
}
