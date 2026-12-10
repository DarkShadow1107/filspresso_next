import assert from "node:assert/strict";
import { test } from "node:test";
import { createObjectUrls, revokeObjectUrls } from "../../src/lib/objectUrls";

test("object URLs are created once and every one is revoked", () => {
	const created: Blob[] = [new Blob(["one"]), new Blob(["two"])];
	const revoked: string[] = [];
	const originalCreate = URL.createObjectURL;
	const originalRevoke = URL.revokeObjectURL;
	let sequence = 0;
	URL.createObjectURL = (blob: Blob) => { created.push(blob); return `blob:preview-${++sequence}`; };
	URL.revokeObjectURL = (url: string) => { revoked.push(url); };
	try {
		const urls = createObjectUrls(created.slice(0, 2));
		assert.deepEqual(urls, ["blob:preview-1", "blob:preview-2"]);
		revokeObjectUrls(urls);
		assert.deepEqual(revoked, urls);
		revokeObjectUrls([]);
		assert.equal(revoked.length, 2);
	} finally {
		URL.createObjectURL = originalCreate;
		URL.revokeObjectURL = originalRevoke;
	}
});
