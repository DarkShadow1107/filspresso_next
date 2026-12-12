import { fileNameFor, type DocumentFrame } from "@/lib/playgroundDocuments";
import WorkspaceIcon from "./WorkspaceIcon";

export default function DocumentDownload({ document }: { document: DocumentFrame }) {
	const { id, name, format } = document;
	if (!format) return null;
	const filename = fileNameFor(name, format);
	return <a className="pgw-document-chip" href={`/api/playground/documents/${id}/export/${format}`} download={filename}>
		<WorkspaceIcon name="download" width={17} height={17} /><span>Download {filename}</span>
	</a>;
}
