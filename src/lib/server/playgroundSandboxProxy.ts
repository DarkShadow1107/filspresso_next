/**
 * Route allowlist and timeouts for the web Playground's sandbox proxy.
 *
 * Repository staging uses `/:id/project/github`. That is three path segments, and the
 * proxy's original two-segment limit rejected it with a 400 before Nest, the AI service
 * or the sandbox ever saw the request. The client then misreported that proxy refusal as
 * a non-empty workspace.
 *
 * Keep this resolution pure so the allowlist and timeouts are testable without Next's
 * router. The staging timeout matches the backend's 180-second import cap; ordinary
 * sandbox calls stay on the short timeout they have always used.
 */
export const SANDBOX_STAGING_TIMEOUT_MS = 180_000;
export const SANDBOX_DEFAULT_TIMEOUT_MS = 25_000;

const SEGMENT = /^[a-z0-9-]+$/;

export type SandboxProxyRoute = {
	target: string;
	timeoutMs: number;
	stream: boolean;
};

export function resolveSandboxProxy(path: readonly string[], method: string): SandboxProxyRoute | null {
	if (path.length > 3 || path.some(part => !SEGMENT.test(part))) return null;
	const verb = method.toUpperCase();
	const staging = path.length === 3;
	if (staging && (path[1] !== "project" || path[2] !== "github" || verb !== "POST")) return null;
	return {
		target: `/api/playground/sandbox${path.length ? `/${path.join("/")}` : ""}`,
		timeoutMs: staging ? SANDBOX_STAGING_TIMEOUT_MS : SANDBOX_DEFAULT_TIMEOUT_MS,
		stream: path.at(-1) === "run" && verb === "POST",
	};
}
