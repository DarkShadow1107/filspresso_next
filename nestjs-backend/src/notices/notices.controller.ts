import { Controller, Get, Header } from "@nestjs/common";
import { NoticesService } from "./notices.service";

/** System-wide announcements contain no account data, so the page is public. */
@Controller("api/playground/notices")
export class NoticesController {
	constructor(private readonly notices: NoticesService) {}

	@Get()
	@Header("Cache-Control", "no-store")
	all() {
		return { version: 1, notices: this.notices.all() };
	}
}
