import { Injectable } from "@nestjs/common";

export type Notice = Readonly<{
	id: string;
	title: string;
	body: string;
	publishedAt: string;
	status: "notice" | "complete";
}>;

/**
 * System-wide product notices. They are not account data, so there is no per-user
 * read state and no database table: every signed-in client sees the same ordered list.
 */
const NOTICES: readonly Notice[] = Object.freeze([
	Object.freeze({
		id: "lfm-2-5-retirement-notice",
		title: "LFM 2.5 retirement notice",
		body: "LFM 2.5 will be retired on 9th December 2026.",
		publishedAt: "2026-12-09T00:00:00.000Z",
		status: "notice" as const,
	}),
	Object.freeze({
		id: "lfm-2-5-retirement-complete",
		title: "LFM 2.5 retirement complete",
		body: "LFM 2.5 models are retired completely on 10th December 2026. The only models currently working are LFM 3 models.",
		publishedAt: "2026-12-10T00:00:00.000Z",
		status: "complete" as const,
	}),
	Object.freeze({
		id: "free-plan-lfm-3",
		title: "Free plan model change",
		body: "The Free plan now uses LFM 3 1.7B.",
		publishedAt: "2026-12-10T00:00:00.000Z",
		status: "notice" as const,
	}),
]);

@Injectable()
export class NoticesService {
	all(): readonly Notice[] {
		return NOTICES;
	}
}
