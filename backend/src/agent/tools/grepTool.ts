/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { readFile, readdir } from 'fs/promises';
import { join, resolve, relative } from 'path';
import { ToolDefinition, ToolExecutor, ToolExecutionContext, ToolResult } from './types.js';

// ─── Schema ─────────────────────────────────────────────────────────────────────

export const GrepToolDefinition: ToolDefinition = {
	name: 'Grep',
	description:
		'Search for a regex pattern across files in the workspace. Returns matching lines ' +
		'with file paths and line numbers. Use this to find where functions, variables, ' +
		'or patterns are used across the codebase.',
	inputSchema: {
		type: 'object',
		properties: {
			pattern: {
				type: 'string',
				description: 'Regex pattern to search for',
			},
			path: {
				type: 'string',
				description: 'Optional subdirectory to search within, relative to workspace root',
			},
			include: {
				type: 'string',
				description: 'Optional file extension filter (e.g., "ts", "py", "js")',
			},
		},
		required: ['pattern'],
	},
	permission: 'none',
};

// ─── Constants ──────────────────────────────────────────────────────────────────

const MAX_MATCHES = 100;
const MAX_FILE_SIZE = 1024 * 512; // 512 KB — skip large files
const IGNORED_DIRS = new Set([
	'node_modules', '.git', 'dist', 'build', 'out',
	'.next', '.nuxt', '__pycache__', '.cache', 'coverage',
]);
const BINARY_EXTENSIONS = new Set([
	'png', 'jpg', 'jpeg', 'gif', 'bmp', 'ico', 'svg',
	'woff', 'woff2', 'ttf', 'eot',
	'zip', 'tar', 'gz', 'bz2',
	'exe', 'dll', 'so', 'dylib',
	'pdf', 'doc', 'docx',
]);

// ─── Executor ───────────────────────────────────────────────────────────────────

export class GrepTool implements ToolExecutor {
	readonly name = 'Grep';

	async execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolResult> {
		const pattern = args.pattern as string;
		const subPath = (args.path as string) || '';
		const includeExt = (args.include as string) || '';

		if (!pattern) {
			return { output: 'Error: pattern is required', isError: true };
		}

		let regex: RegExp;
		try {
			regex = new RegExp(pattern, 'gi');
		} catch (err) {
			return { output: `Error: invalid regex — ${(err as Error).message}`, isError: true };
		}

		const searchRoot = resolve(join(ctx.workspacePath, subPath));

		if (!searchRoot.startsWith(resolve(ctx.workspacePath))) {
			return { output: 'Error: path escapes workspace boundary', isError: true };
		}

		try {
			const matches = await searchFiles(searchRoot, regex, ctx.workspacePath, includeExt);

			if (matches.length === 0) {
				return { output: `No matches found for pattern: ${pattern}`, isError: false };
			}

			const truncated = matches.length > MAX_MATCHES;
			const display = matches.slice(0, MAX_MATCHES);
			let output = display.map(m => `${m.file}:${m.line}: ${m.text}`).join('\n');

			if (truncated) {
				output += `\n\n... and ${matches.length - MAX_MATCHES} more matches (showing first ${MAX_MATCHES})`;
			} else {
				output += `\n\n${matches.length} match(es) found`;
			}

			return { output, isError: false };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			return { output: `Error searching files: ${message}`, isError: true };
		}
	}
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

interface GrepMatch {
	file: string;
	line: number;
	text: string;
}

async function searchFiles(
	dir: string,
	regex: RegExp,
	workspaceRoot: string,
	includeExt: string,
): Promise<GrepMatch[]> {
	const results: GrepMatch[] = [];

	async function walk(currentDir: string): Promise<void> {
		if (results.length >= MAX_MATCHES * 2) {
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

			if (entry.isDirectory()) {
				await walk(fullPath);
				continue;
			}

			// Skip binary files
			const ext = entry.name.split('.').pop()?.toLowerCase() || '';
			if (BINARY_EXTENSIONS.has(ext)) {
				continue;
			}

			// Extension filter
			if (includeExt && ext !== includeExt.toLowerCase()) {
				continue;
			}

			const relativePath = relative(workspaceRoot, fullPath);

			try {
				const content = await readFile(fullPath, 'utf-8');
				if (content.length > MAX_FILE_SIZE) {
					continue;
				}

				const lines = content.split('\n');
				for (let i = 0; i < lines.length; i++) {
					regex.lastIndex = 0; // reset for global regex
					if (regex.test(lines[i])) {
						results.push({
							file: relativePath,
							line: i + 1,
							text: lines[i].trim().slice(0, 200),
						});
						if (results.length >= MAX_MATCHES * 2) {
							return;
						}
					}
				}
			} catch {
				// Skip files that can't be read
			}
		}
	}

	await walk(dir);
	return results;
}
