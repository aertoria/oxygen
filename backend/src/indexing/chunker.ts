/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface CodeChunk {
	content: string;
	filePath: string;
	startLine: number;
	endLine: number;
	type: 'function' | 'class' | 'method' | 'block';
	language: string;
	name?: string;
}

/**
 * Language detection from file extension
 */
export function detectLanguage(filePath: string): string {
	const ext = filePath.split('.').pop()?.toLowerCase();
	const langMap: Record<string, string> = {
		'ts': 'typescript',
		'tsx': 'typescript',
		'js': 'javascript',
		'jsx': 'javascript',
		'py': 'python',
		'rs': 'rust',
		'go': 'go',
		'java': 'java',
		'c': 'c',
		'cpp': 'cpp',
		'h': 'c',
		'hpp': 'cpp',
		'cs': 'csharp',
		'rb': 'ruby',
		'php': 'php',
		'swift': 'swift',
		'kt': 'kotlin',
		'scala': 'scala',
		'md': 'markdown',
		'json': 'json',
		'yaml': 'yaml',
		'yml': 'yaml',
		'toml': 'toml',
		'css': 'css',
		'scss': 'scss',
		'html': 'html',
	};
	return langMap[ext || ''] || 'plaintext';
}

/**
 * Simple line-based chunking. Splits file into overlapping chunks.
 * Used as fallback when tree-sitter is not available for a language.
 */
export function chunkByLines(
	filePath: string,
	content: string,
	language: string,
	maxLines: number = 50,
	overlapLines: number = 10,
): CodeChunk[] {
	const lines = content.split('\n');
	if (lines.length <= maxLines) {
		return [{
			content,
			filePath,
			startLine: 1,
			endLine: lines.length,
			type: 'block',
			language,
		}];
	}

	const chunks: CodeChunk[] = [];
	let start = 0;

	while (start < lines.length) {
		const end = Math.min(start + maxLines, lines.length);
		chunks.push({
			content: lines.slice(start, end).join('\n'),
			filePath,
			startLine: start + 1,
			endLine: end,
			type: 'block',
			language,
		});
		start += maxLines - overlapLines;
	}

	return chunks;
}

/**
 * Smart chunking: tries to split on function/class boundaries using regex heuristics.
 * A lightweight alternative to full tree-sitter parsing.
 */
export function chunkFile(filePath: string, content: string, language: string): CodeChunk[] {
	// For now, use line-based chunking as default.
	// Tree-sitter integration can be added later for better semantic chunking.
	return chunkByLines(filePath, content, language, 50, 10);
}
