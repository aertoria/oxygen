/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { readdir, stat } from 'fs/promises';
import { join, resolve, relative } from 'path';
import { ToolDefinition, ToolExecutor, ToolExecutionContext, ToolResult } from './types.js';

// ─── Schema ─────────────────────────────────────────────────────────────────────

export const GlobToolDefinition: ToolDefinition = {
	name: 'Glob',
	description:
		'Find files by name pattern in the workspace. Returns matching file paths. ' +
		'Use this to discover project structure and find files by extension or name.',
	inputSchema: {
		type: 'object',
		properties: {
			pattern: {
				type: 'string',
				description: 'Glob pattern to match (e.g., "src/**/*.ts", "*.json", "test/")',
			},
			path: {
				type: 'string',
				description: 'Optional subdirectory to search within, relative to workspace root',
			},
		},
		required: ['pattern'],
	},
	permission: 'none',
};

// ─── Constants ──────────────────────────────────────────────────────────────────

const MAX_RESULTS = 200;
const IGNORED_DIRS = new Set([
	'node_modules', '.git', 'dist', 'build', 'out',
	'.next', '.nuxt', '__pycache__', '.cache', 'coverage',
]);

// ─── Executor ───────────────────────────────────────────────────────────────────

export class GlobTool implements ToolExecutor {
	readonly name = 'Glob';

	async execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolResult> {
		const pattern = args.pattern as string;
		const subPath = (args.path as string) || '';

		if (!pattern) {
			return { output: 'Error: pattern is required', isError: true };
		}

		const searchRoot = resolve(join(ctx.workspacePath, subPath));

		if (!searchRoot.startsWith(resolve(ctx.workspacePath))) {
			return { output: 'Error: path escapes workspace boundary', isError: true };
		}

		try {
			const matches = await walkAndMatch(searchRoot, pattern, ctx.workspacePath);
			if (matches.length === 0) {
				return { output: `No files matched pattern: ${pattern}`, isError: false };
			}

			const truncated = matches.length > MAX_RESULTS;
			const display = matches.slice(0, MAX_RESULTS);
			let output = display.join('\n');

			if (truncated) {
				output += `\n\n... and ${matches.length - MAX_RESULTS} more files (showing first ${MAX_RESULTS})`;
			} else {
				output += `\n\n${matches.length} file(s) found`;
			}

			return { output, isError: false };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { output: `Error searching files: ${message}`, isError: true };
		}
	}
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

async function walkAndMatch(dir: string, pattern: string, workspaceRoot: string): Promise<string[]> {
	const results: string[] = [];
	const regex = globToRegex(pattern);

	async function walk(currentDir: string): Promise<void> {
		if (results.length >= MAX_RESULTS * 2) {
			return;
		}

		let entries;
		try {
			entries = await readdir(currentDir, { withFileTypes: true });
		} catch {
			return;
		}

		for (const entry of entries) {
			if (IGNORED_DIRS.has(entry.name)) {
				continue;
			}

			const fullPath = join(currentDir, entry.name);
			const relativePath = relative(workspaceRoot, fullPath);

			if (entry.isDirectory()) {
				await walk(fullPath);
			} else if (regex.test(relativePath) || regex.test(entry.name)) {
				results.push(relativePath);
			}
		}
	}

	await walk(dir);
	results.sort();
	return results;
}

function globToRegex(pattern: string): RegExp {
	const regex = pattern
		.replace(/[.+^${}()|[\]\\]/g, '\\$&')   // escape special regex chars
		.replace(/\*\*/g, '<<<GLOBSTAR>>>')        // placeholder for **
		.replace(/\*/g, '[^/]*')                   // * matches anything except /
		.replace(/<<<GLOBSTAR>>>/g, '.*')          // ** matches everything
		.replace(/\?/g, '[^/]');                   // ? matches one char

	return new RegExp(regex);
}
