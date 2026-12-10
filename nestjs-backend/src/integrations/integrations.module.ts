import { Global, Module } from "@nestjs/common";
import { RustCryptoAdapter } from "./rust-crypto/rust-crypto.adapter";
import { JavaInvoiceAdapter } from "./java-invoice/java-invoice.adapter";
import { GoOpsAdapter } from "./go-ops/go-ops.adapter";

@Global()
@Module({
	providers: [RustCryptoAdapter, JavaInvoiceAdapter, GoOpsAdapter],
	exports: [RustCryptoAdapter, JavaInvoiceAdapter, GoOpsAdapter],
})
export class IntegrationsModule {}
