

import {
    Contract,
    getAddress,
    isHexString,
    type Provider,
} from "ethers";

// The numeric values must match Solidity's InvoiceStatus enum.
export enum InvoiceStatus {
    None = 0,
    Open = 1,
    Paid = 2,
    Cancelled = 3,
}

export interface Invoice {
    merchant: string;
    amount: bigint;
    expiry: bigint;
    detailsHash: string;
    status: InvoiceStatus;
}

const PAYLINK_ABI = [
    "function getInvoice(address merchant, bytes32 invoiceId) view returns (tuple(address merchant, uint256 amount, uint256 expiry, bytes32 detailsHash, uint8 status))",
];

export async function getInvoice(
    provider: Provider,
    payLinkAddress: string,
    merchant: string,
    invoiceId: string,
): Promise<Invoice> {
    const normalizedAddress = getAddress(payLinkAddress);
    const normalizedMerchant = getAddress(merchant);

    if (!isHexString(invoiceId, 32)) {
        throw new Error("invoiceId must be exactly 32 bytes");
    }

    const payLink = new Contract(
        normalizedAddress,
        PAYLINK_ABI,
        provider,
    );

    const result = await payLink
        .getFunction("getInvoice")
        .staticCall(normalizedMerchant, invoiceId);

    const statusValue = Number(result[4]);

    if (
        !Number.isInteger(statusValue) ||
        statusValue < InvoiceStatus.None ||
        statusValue > InvoiceStatus.Cancelled
    ) {
        throw new Error(`Unexpected invoice status: ${statusValue}`);
    }

    const invoice: Invoice = {
        merchant: getAddress(result[0]),
        amount: result[1],
        expiry: result[2],
        detailsHash: result[3],
        status: statusValue as InvoiceStatus,
    };

    if (invoice.merchant !== normalizedMerchant) {
        throw new Error("Returned invoice merchant does not match request");
    }

    if (invoice.status === InvoiceStatus.None) {
        throw new Error("Invoice does not exist");
    }

    return invoice;
}
