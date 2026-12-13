export const PROJECT_FILE_BYTES = 8 * 1024 * 1024;

/** Portable relative paths shared by repository staging and agent file tools. */
export function isAgentWorkspacePath(value: string): boolean {
	return !!value && value.length <= 240 && !/[\x00-\x1f\x7f-\x9f\\:*?"<>|]/.test(value) && value.split("/").every(part => {
		if (!part || part === "." || part === ".." || /[ .]$/.test(part)) return false;
		return !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/.test(part.split(".")[0].trimEnd().toUpperCase());
	});
}
