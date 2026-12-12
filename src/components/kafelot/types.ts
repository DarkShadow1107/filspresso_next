import type { CoffeeProduct } from "@/data/coffee";
import type { TextModelKey } from "@/lib/modelAccess";

export type MoleculeMessageView = {
	chembl_id?: string;
	name?: string;
	smiles?: string;
	molecular_formula?: string;
	molecular_weight?: number;
	svg?: string;
	sdf?: string;
	[key: string]: unknown;
};

export type Message = {
	id?: string;
	role: "user" | "assistant" | "system";
	content: string;
	products?: CoffeeProduct[];
	image?: string;
	images?: string[];
	modelUsed?: string;
	molecule?: MoleculeMessageView;
};
export type ChatHistory = {
	id: string;
	timestamp: number;
	messages: Message[];
	preview: string;
	model: TextModelKey;
	category: "coffee" | "chemistry" | "general";
};
