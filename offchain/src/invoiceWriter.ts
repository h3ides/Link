
import {
    Contract,
    getAddress,
    isHexString,
    type Signer,
    type TransactionReceipt,
} from "ethers";

const PAYLINK_ABI = [
    "function createInvoice(bytes32 invoiceId,uint256 amount,uint256 expiry,bytes32 detailsHash)",
    "function cancelInvoice(bytes32 invoiceId)",
];

export interface CreateInvoiceParams {
    payLinkAddress: string;
    chainId: number;
    invoiceId: string;
    amount: bigint;
    expiry: bigint;
    detailsHash: string;
}

/**
 * Creates an invoice on PayLink using the connected merchant wallet.
 *
 * The merchant is derived from the signer (msg.sender).
 * Amount is denominated in the payment token's smallest units.
 */
export async function createInvoice(
    merchant: Signer,
    params: CreateInvoiceParams,
): Promise<TransactionReceipt> {
    const {
        payLinkAddress,
        chainId,
        invoiceId,
        amount,
        expiry,
        detailsHash,
    } = params;

    const provider = merchant.provider;

    if (!provider) {
        throw new Error(
            "Merchant signer must have a connected provider",
        );
    }

    if (!Number.isSafeInteger(chainId) || chainId <= 0) {
        throw new Error("Invalid expected chain ID");
    }

    if (!isHexString(invoiceId, 32)) {
        throw new Error("invoiceId must be exactly 32 bytes");
    }

    if (invoiceId === `0x${"00".repeat(32)}`) {
        throw new Error("Invoice ID cannot be zero");
    }

    if (!isHexString(detailsHash, 32)) {
        throw new Error("detailsHash must be exactly 32 bytes");
    }

    if (amount <= 0n) {
        throw new Error("Invoice amount must be greater than zero");
    }

    if (expiry <= 0n) {
        throw new Error("Invoice expiry must be greater than zero");
    }

    // Verify the connected wallet's network.
    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(chainId)) {
        throw new Error(
            `Wrong network: expected ${chainId}, got ${network.chainId}`,
        );
    }

    // Ensure invoice expiry is in the future.
    const latestBlock = await provider.getBlock("latest");

    if (!latestBlock) {
        throw new Error("Could not retrieve latest block");
    }

    if (expiry <= BigInt(latestBlock.timestamp)) {
        throw new Error("Invoice expiry must be in the future");
    }

    // Connect the merchant signer to PayLink.
    const payLink = new Contract(
        getAddress(params.payLinkAddress),
        PAYLINK_ABI,
        merchant,
    );

    // Merchant signs and broadcasts createInvoice().
    const tx = await payLink
        .getFunction("createInvoice")(
            invoiceId,
            amount,
            expiry,
            detailsHash,
        );

    const receipt = await tx.wait();

    if (!receipt || receipt.status !== 1) {
        throw new Error("Invoice creation transaction failed");
    }

    return receipt;
}


/**
 * Cancels an open invoice using the connected merchant wallet.
 */
export async function cancelInvoice(
    merchant: Signer,
    params: {
        payLinkAddress: string;
        chainId: number;
        invoiceId: string;
    },
): Promise<TransactionReceipt> {
    const provider = merchant.provider;

    if (!provider) {
        throw new Error("Merchant signer must have a connected provider");
    }

    if (!Number.isSafeInteger(params.chainId) || params.chainId <= 0) {
        throw new Error("Invalid expected chain ID");
    }

    if (!isHexString(params.invoiceId, 32)) {
        throw new Error("invoiceId must be exactly 32 bytes");
    }

    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(params.chainId)) {
        throw new Error(
            `Wrong network: expected ${params.chainId}, got ${network.chainId}`,
        );
    }

    const payLink = new Contract(
        getAddress(params.payLinkAddress),
        PAYLINK_ABI,
        merchant,
    );

    const tx = await payLink
        .getFunction("cancelInvoice")(params.invoiceId);

    const receipt = await tx.wait();

    if (!receipt || receipt.status !== 1) {
        throw new Error("Invoice cancellation transaction failed");
    }

    return receipt;
}
