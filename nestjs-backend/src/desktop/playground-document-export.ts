import { BadRequestException } from "@nestjs/common";
import { Document, HeadingLevel, Packer, Paragraph } from "docx";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import PptxGenJS from "pptxgenjs";
import { join } from "path";
import { existsSync } from "fs";
import { MAX_DOCUMENT_CONTENT_LENGTH } from "./playground-documents.service";

export const EXPORT_MIME = {
	pdf: "application/pdf",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;
export type ExportFormat = keyof typeof EXPORT_MIME;

/** Check the same limits before promising a download and when rendering it. */
export function exportLines(name: string, content: string, format: ExportFormat): string[] {
	if (typeof content !== "string" || content.length > MAX_DOCUMENT_CONTENT_LENGTH || typeof name !== "string" || name.length > 120) throw new BadRequestException("Invalid document content.");
	const lines = content.replace(/\r\n?/g, "\n").split("\n");
	if (lines.length > 5000) throw new BadRequestException("Document has too many lines to export.");
	if (format === "xlsx") for (const line of lines) {
		const cells = line.split("\t");
		if (cells.length > 100 || cells.some(cell => cell.length > 32767)) throw new BadRequestException("Spreadsheet row exceeds export limits.");
	}
	if (format === "pptx" && (lines.reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 90)), 0) > 1200 ||
		lines.filter(line => /^#{1,3}\s+/.test(line)).length > 100)) throw new BadRequestException("Presentation exceeds export limits.");
	return lines;
}

/** Spreadsheet cells are always strings, never formulas. */
export async function exportDocument(name: string, content: string, format: ExportFormat): Promise<Buffer> {
	const lines = exportLines(name, content, format);
	if (format === "docx") return Packer.toBuffer(new Document({ sections: [{ children: lines.map(line => {
		const heading = line.match(/^(#{1,3})\s+(.+)$/);
		return heading ? new Paragraph({ text: heading[2], heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][heading[1].length - 1] }) : new Paragraph(line);
	}) }] }));
	if (format === "xlsx") {
		const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet("Document");
		// Tab-separated input produces columns; plain text uses one cell per line.
		for (const line of lines) {
			const cells = line.split("\t");
			sheet.addRow(cells);
		}
		sheet.columns.forEach(column => { column.width = 24; });
		sheet.getRow(1).font = { bold: true };
		sheet.eachRow(row => { row.alignment = { vertical: "top", wrapText: true }; });
		return Buffer.from(await workbook.xlsx.writeBuffer());
	}
	if (format === "pptx") {
		const pptx = new PptxGenJS(); pptx.layout = "LAYOUT_WIDE";
		let title = name, body: string[] = [];
		const flush = () => {
			const slide = pptx.addSlide();
			slide.addText(title, { x: 0.6, y: 0.4, w: 12, h: 0.9, fontSize: 28, bold: true, color: "203453", fit: "shrink" });
			slide.addText(body.join("\n"), { x: 0.6, y: 1.6, w: 12, h: 5.3, fontSize: 20, valign: "top", fit: "shrink", paraSpaceAfter: 12 });
			body = [];
		};
		for (const line of lines) {
			const heading = line.match(/^#{1,3}\s+(.+)$/);
			if (heading) {
				if (body.length || title !== name) flush();
				title = heading[1];
			} else if (line.trim()) {
				for (const piece of line.match(/.{1,90}/gu) ?? []) {
					if (body.length === 6) flush();
					body.push(piece);
				}
			}
		}
		flush();
		return Buffer.from(await pptx.write({ outputType: "nodebuffer" }) as Buffer);
	}
	if (format === "pdf") {
		const pdf = new PDFDocument({ autoFirstPage: true }); const chunks: Buffer[] = [];
		const result = new Promise<Buffer>((resolve, reject) => { pdf.on("data", chunk => chunks.push(chunk)); pdf.on("end", () => resolve(Buffer.concat(chunks))); pdf.on("error", reject); });
		const embedded = join(process.cwd(), "assets", "playground-export.ttf");
		const local = join("public", "fonts", "poppins-v24-devanagari_latin_latin-ext-regular.ttf");
		const font = [embedded, join(process.cwd(), local), join(process.cwd(), "..", local)].find(existsSync);
		if (!font) throw new Error("Document export font is unavailable.");
		pdf.font(font).fontSize(18).text(name).moveDown();
		for (const line of lines) {
			const heading = line.match(/^#{1,3}\s+(.+)$/);
			if (heading) pdf.fontSize(14).text(heading[1]).moveDown(0.35);
			else if (line.trim()) pdf.fontSize(10).text(line, { lineGap: 2 });
			else pdf.moveDown(0.5);
		}
		pdf.end(); return result;
	}
	throw new BadRequestException("Unsupported document format.");
}
