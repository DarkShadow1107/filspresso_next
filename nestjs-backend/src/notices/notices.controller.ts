import { Controller, Get, Header, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { NoticesService } from "./notices.service";

@Controller("api/playground/notices")
@UseGuards(JwtAuthGuard)
export class NoticesController {
	constructor(private readonly notices: NoticesService) {}

	@Get()
	@Header("Cache-Control", "no-store")
	all() {
		return { version: 1, notices: this.notices.all() };
	}
}
