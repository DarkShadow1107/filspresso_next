import type { UserSubscriptionTier } from "@/lib/modelAccess";
import {
	ALLOWED_VISION_UPLOAD_EXTENSIONS,
	ALLOWED_VISION_UPLOAD_MIME_TYPES,
	DIRECT_UPLOAD_EXTENSIONS,
	DIRECT_UPLOAD_MIME_TYPES,
	VISION_MIN_SHORT_EDGE_PX,
	tierCanAutoConvertVisionImage,
} from "@/lib/entitlements";

// Set views of the shared lists, for the hot-path membership checks below.
const ALLOWED_VISION_UPLOAD_EXTENSIONS_SET = new Set(ALLOWED_VISION_UPLOAD_EXTENSIONS);
const ALLOWED_VISION_UPLOAD_MIME_TYPES_SET = new Set(ALLOWED_VISION_UPLOAD_MIME_TYPES);
const DIRECT_UPLOAD_MIME_TYPES_SET = new Set(DIRECT_UPLOAD_MIME_TYPES);
const DIRECT_UPLOAD_EXTENSIONS_SET = new Set(DIRECT_UPLOAD_EXTENSIONS);

export function normalizeImageMime(value: unknown): string {
	const normalized = String(value || "")
		.trim()
		.toLowerCase();
	if (normalized === "image/jpg") return "image/jpeg";
	return normalized;
}

export function extractFileExtension(name: string): string {
	const match = /\.([a-z0-9]+)$/i.exec(name || "");
	return match ? match[1].toLowerCase() : "";
}

function isAllowedVisionUploadType(mime: string, extension: string): boolean {
	if (extension) return ALLOWED_VISION_UPLOAD_EXTENSIONS_SET.has(extension);
	if (mime && ALLOWED_VISION_UPLOAD_MIME_TYPES_SET.has(mime)) return true;
	return false;
}

export function isDirectPngOrJpegType(mime: string, extension: string): boolean {
	if (mime && DIRECT_UPLOAD_MIME_TYPES_SET.has(mime)) return true;
	if (extension && DIRECT_UPLOAD_EXTENSIONS_SET.has(extension)) return true;
	return false;
}

function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
	return new Promise((resolve, reject) => {
		const objectUrl = URL.createObjectURL(file);
		const probe = document.createElement("img");

		probe.onload = () => {
			const width = probe.naturalWidth || probe.width;
			const height = probe.naturalHeight || probe.height;
			URL.revokeObjectURL(objectUrl);
			resolve({ width, height });
		};

		probe.onerror = () => {
			URL.revokeObjectURL(objectUrl);
			reject(new Error("IMAGE_DECODE_FAILED"));
		};

		probe.src = objectUrl;
	});
}

export async function convertVisionUploadToJpegPreview(file: File, minDimensionPx: number): Promise<File> {
	const objectUrl = URL.createObjectURL(file);
	try {
		const imageElement = await new Promise<HTMLImageElement>((resolve, reject) => {
			const probe = document.createElement("img");
			probe.onload = () => resolve(probe);
			probe.onerror = () => reject(new Error("IMAGE_DECODE_FAILED"));
			probe.src = objectUrl;
		});

		const width = imageElement.naturalWidth || imageElement.width;
		const height = imageElement.naturalHeight || imageElement.height;
		if (!width || !height) {
			throw new Error("IMAGE_DECODE_FAILED");
		}

		const scale = Math.max(1, minDimensionPx / width, minDimensionPx / height);
		const targetWidth = Math.max(minDimensionPx, Math.ceil(width * scale));
		const targetHeight = Math.max(minDimensionPx, Math.ceil(height * scale));

		const canvas = document.createElement("canvas");
		canvas.width = targetWidth;
		canvas.height = targetHeight;
		const context = canvas.getContext("2d");
		if (!context) {
			throw new Error("CANVAS_CONTEXT_UNAVAILABLE");
		}

		context.fillStyle = "#ffffff";
		context.fillRect(0, 0, targetWidth, targetHeight);
		context.drawImage(imageElement, 0, 0, targetWidth, targetHeight);

		const jpegBlob = await new Promise<Blob | null>((resolve) => {
			canvas.toBlob(resolve, "image/jpeg", 0.9);
		});
		if (!jpegBlob) {
			throw new Error("JPEG_PREVIEW_CONVERSION_FAILED");
		}

		const baseName = file.name.replace(/\.[^.]+$/, "").trim() || "upload";
		return new File([jpegBlob], `${baseName}.jpg`, { type: "image/jpeg" });
	} finally {
		URL.revokeObjectURL(objectUrl);
	}
}

export async function combinePromptImagesAsJpeg(files: File[]): Promise<File> {
	if (files.length === 1) {
		return files[0];
	}

	const loadedImages = await Promise.all(
		files.map(async (file) => {
			const objectUrl = URL.createObjectURL(file);
			try {
				const imageElement = await new Promise<HTMLImageElement>((resolve, reject) => {
					const probe = document.createElement("img");
					probe.onload = () => resolve(probe);
					probe.onerror = () => reject(new Error("IMAGE_DECODE_FAILED"));
					probe.src = objectUrl;
				});

				const width = imageElement.naturalWidth || imageElement.width;
				const height = imageElement.naturalHeight || imageElement.height;
				if (!width || !height) {
					throw new Error("IMAGE_DECODE_FAILED");
				}

				return { imageElement, width, height, cleanup: () => URL.revokeObjectURL(objectUrl) };
			} catch (error) {
				URL.revokeObjectURL(objectUrl);
				throw error;
			}
		}),
	);

	try {
		const maxWidth = 1024;
		const gap = 12;
		const scaledEntries = loadedImages.map((entry) => {
			const scale = Math.min(1, maxWidth / entry.width);
			return {
				...entry,
				targetWidth: Math.max(1, Math.round(entry.width * scale)),
				targetHeight: Math.max(1, Math.round(entry.height * scale)),
			};
		});

		const canvas = document.createElement("canvas");
		canvas.width = Math.max(...scaledEntries.map((entry) => entry.targetWidth));
		canvas.height =
			scaledEntries.reduce((sum, entry) => sum + entry.targetHeight, 0) + Math.max(0, scaledEntries.length - 1) * gap;

		const context = canvas.getContext("2d");
		if (!context) {
			throw new Error("CANVAS_CONTEXT_UNAVAILABLE");
		}

		context.fillStyle = "#ffffff";
		context.fillRect(0, 0, canvas.width, canvas.height);

		let offsetY = 0;
		for (const entry of scaledEntries) {
			const offsetX = Math.floor((canvas.width - entry.targetWidth) / 2);
			context.drawImage(entry.imageElement, offsetX, offsetY, entry.targetWidth, entry.targetHeight);
			offsetY += entry.targetHeight + gap;
		}

		const jpegBlob = await new Promise<Blob | null>((resolve) => {
			canvas.toBlob(resolve, "image/jpeg", 0.9);
		});
		if (!jpegBlob) {
			throw new Error("IMAGE_COLLAGE_FAILED");
		}

		return new File([jpegBlob], `coffee-helper-multi-${Date.now()}.jpg`, { type: "image/jpeg" });
	} finally {
		for (const entry of loadedImages) {
			entry.cleanup();
		}
	}
}

export async function validateVisionUploadCandidate(
	file: File,
	tier: UserSubscriptionTier,
): Promise<{ ok: true } | { ok: false; message: string }> {
	const mime = normalizeImageMime(file.type);
	const extension = extractFileExtension(file.name);

	if (!isAllowedVisionUploadType(mime, extension)) {
		return {
			ok: false,
			message: "Unsupported file type. Allowed: WEBP, PNG, AVIF, TIFF, SVG, JPG, JPEG, HEIC.",
		};
	}

	const autoConvertAllowed = tierCanAutoConvertVisionImage(tier);
	if (!autoConvertAllowed && !isDirectPngOrJpegType(mime, extension)) {
		return {
			ok: false,
			message:
				"BASIC and PLUS allow PNG/JPG only. PRO, MAX, and ULTIMATE include auto-convert to JPG for additional image formats.",
		};
	}

	if (!autoConvertAllowed) {
		let dimensions: { width: number; height: number };
		try {
			dimensions = await readImageDimensions(file);
		} catch {
			return {
				ok: false,
				message: "Could not read this image. Please upload a valid PNG or JPG file.",
			};
		}

		if (dimensions.width < VISION_MIN_SHORT_EDGE_PX || dimensions.height < VISION_MIN_SHORT_EDGE_PX) {
			return {
				ok: false,
				message: `Image is too small. Minimum supported size is ${VISION_MIN_SHORT_EDGE_PX}x${VISION_MIN_SHORT_EDGE_PX}px.`,
			};
		}
	}

	return { ok: true };
}
