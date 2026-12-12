import type { NextRequest } from "next/server";
import { proxyBackendRequest, proxyBackendStream } from "@/lib/server/backend";
import { resolveSandboxProxy } from "@/lib/server/playgroundSandboxProxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path?: string[] }> };

async function proxy(request: NextRequest, context: Context) {
	const { path = [] } = await context.params;
	const route = resolveSandboxProxy(path, request.method);
	if (!route) return Response.json({ error: "INVALID_SANDBOX_OPERATION", message: "Invalid sandbox operation." }, { status: 400 });
	return route.stream
		? proxyBackendStream(request, route.target)
		: proxyBackendRequest(request, route.target, { timeoutMs: route.timeoutMs, retry: request.method === "GET" });
}
export { proxy as GET, proxy as POST, proxy as PUT, proxy as DELETE };
