/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { exec } from 'child_process';
import { resolve } from 'path';
import { ToolDefinition, ToolExecutor, ToolExecutionContext, ToolResult } from './types.js';

// ─── Schema ─────────────────────────────────────────────────────────────────────

export const BashToolDefinition: ToolDefinition = {
	name: 'Bash',
	description:
		'Execute a shell command in the workspace directory. Returns stdout and stderr. ' +
		'Use this for running tests, git operations, installing dependencies, etc. ' +
		'Commands run with a 30-second timeout.',
	inputSchema: {
		type: 'object',
		properties: {
			command: {
				type: 'string',
				description: 'The shell command to execute',
			},
			description: {
				type: 'string',
				description: 'Brief description of what this command does (shown to user for approval)',
			},
		},
		required: ['command'],
	},
	permission: 'required',
};

// ─── Constants ──────────────────────────────────────────────────────────────────

const TIMEOUT_MS = 30_000;
const MAX_OUTPUT_CHARS = 50_000;

// ─── Executor ───────────────────────────────────────────────────────────────────

export class BashTool implements ToolExecutor {
	readonly name = 'Bash';

	async execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolResult> {
		const command = args.command as string;

		if (!command) {
			return { output: 'Error: command is required', isError: true };
		}

		const cwd = resolve(ctx.workspacePath);

		return new Promise<ToolResult>((resolvePromise) => {
			const child = exec(command, {
				cwd,
				timeout: TIMEOUT_MS,
				maxBuffer: 1024 * 1024 * 5,  // 5 MB
				env: { ...process.env, PAGER: 'cat' },
			}, (error, stdout, stderr) => {
				const parts: string[] = [];

				if (stdout) {
					parts.push(truncate(stdout, MAX_OUTPUT_CHARS));
				}
				if (stderr) {
					parts.push(`[stderr]\n${truncate(stderr, MAX_OUTPUT_CHARS)}`);
				}
				if (error && error.killed) {
					parts.push(`[killed] Command timed out after ${TIMEOUT_MS / 1000}s`);
				}

				const exitCode = error?.code ?? 0;
				parts.push(`\n[exit code: ${exitCode}]`);

				resolvePromise({
					output: parts.join('\n') || '(no output)',
					isError: exitCode !== 0,
				});
			});

			// Safety: kill if still running after timeout + grace period
			setTimeout(() => {
				child.kill('SIGKILL');
			}, TIMEOUT_MS + 5_000);
		});
	}
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

function truncate(text: string, maxChars: number): string {
	if (text.length <= maxChars) {
		return text;
	}
	return text.slice(0, maxChars) + `\n... (truncated, ${text.length - maxChars} chars omitted)`;
}
