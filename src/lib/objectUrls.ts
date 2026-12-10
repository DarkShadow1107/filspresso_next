/** Create preview URLs once per file list; callers revoke them in effect cleanup. */
export function createObjectUrls(files: readonly Blob[]): string[] {
	return files.map(file => URL.createObjectURL(file));
}

/** Release every preview URL. Safe to call with an empty list. */
export function revokeObjectUrls(urls: readonly string[]): void {
	for (const url of urls) URL.revokeObjectURL(url);
}
