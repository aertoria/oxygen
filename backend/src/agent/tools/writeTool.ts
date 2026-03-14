/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { writeFile, mkdir } from 'fs/promises';
import { join, resolve, dirname } from 'path';
import { ToolDefinition, ToolExecutor, ToolExecutionContext, ToolResult } from './types.js';

// ─── Schema ─────────────────────────────────────────────────────────────────────

export const WriteToolDefinition: ToolDefinition = {
	name: 'Write',
	description:
		'Create or overwrite a file with the given content. ' +
		'Parent directories are created automatically if they do not exist.',
	inputSchema: {
		type: 'object',
		properties: {
			file_path: {
				type: 'string',
				description: 'Path to the file, relative to the workspace root',
			},
			content: {
				type: 'string',
				description: 'The full content to write to the file',
			},
		},
		required: ['file_path', 'content'],
	},
	permission: 'required',
};

// ─── Executor ───────────────────────────────────────────────────────────────────

export class WriteTool implements ToolExecutor {
	readonly name = 'Write';

	async execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolResult> {
		const filePath = args.file_path as string;
		const content = args.content as string;

		if (!filePath) {
			return { output: 'Error: file_path is required', isError: true };
		}
		if (typeof content !== 'string') {
			return { output: 'Error: content is required and must be a string', isError: true };
		}

		const absolutePath = resolve(join(ctx.workspacePath, filePath));

		if (!absolutePath.startsWith(resolve(ctx.workspacePath))) {
			return { output: 'Error: path escapes workspace boundary', isError: true };
		}

		try {
			await mkdir(dirname(absolutePath), { recursive: true });
			await writeFile(absolutePath, content, 'utf-8');
			return { output: `Successfully wrote ${content.split('\n').length} lines to ${filePath}`, isError: false };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { output: `Error writing file: ${message}`, isError: true };
		}
	}
}
