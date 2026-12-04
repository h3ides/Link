
import {
    Contract,
    getAddress,
    verifyTypedData,
    type Signer,
    type TypedDataDomain,
    type TypedDataField,
} from "ethers";

import type { PublicConfig } from "./publicConfig.js";
import { getInvoice, InvoiceStatus } from "./invoice.js";

export interface PaymentAuthorization {
    payer: string;
    invoiceId: string;
    merchant: string;
    token: string;
    amount: bigint;
    nonce: bigint;
    deadline: bigint;
}

export interface SignedPaymentAuthorization {
    authorization: PaymentAuthorization;
    signature: string;
}

// EIP-712 domain must match PayLink.sol.
export function createPaymentDomain(
    config: Pick<PublicConfig, "chainId" | "payLinkAddress">,
): TypedDataDomain {
    return {
        name: "PayLink",
        version: "1",
        chainId: config.chainId,
        verifyingContract: getAddress(config.payLinkAddress),
    };
}

// EIP-712 type must match PAYMENT_TYPEHASH in PayLink.sol.
export const paymentTypes: Record<string, TypedDataField[]> = {
    Payment: [
        { name: "payer", type: "address" },
        { name: "invoiceId", type: "bytes32" },
        { name: "merchant", type: "address" },
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
    ],
};

const PAYLINK_ABI = [
    "function nonces(address owner) view returns (uint256)",
    "function paymentToken() view returns (address)",
];

export async function signPaymentAuthorization(
    customer: Signer,
    config: PublicConfig,
    merchant: string,
    invoiceId: string,
    deadline: bigint,
): Promise<SignedPaymentAuthorization> {
    const provider = customer.provider;

    if (!provider) {
        throw new Error("Customer signer must have a connected provider");
    }

    const normalizedMerchant = getAddress(merchant);
    const payer = getAddress(await customer.getAddress());

    // Verify the connected wallet's network.
    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(config.chainId)) {
        throw new Error(
            `Wrong network: expected ${config.chainId}, got ${network.chainId}`,
        );
    }

    // Read the invoice using the connected provider.
    const invoice = await getInvoice(
        provider,
        config.payLinkAddress,
        normalizedMerchant,
        invoiceId,
    );

    if (invoice.status !== InvoiceStatus.Open) {
        throw new Error("Invoice is not open");
    }

    const latestBlock = await provider.getBlock("latest");

    if (!latestBlock) {
        throw new Error("Could not retrieve latest block");
    }

    const currentTimestamp = BigInt(latestBlock.timestamp);

    if (invoice.expiry <= currentTimestamp) {
        throw new Error("Invoice has expired");
    }

    if (deadline <= currentTimestamp) {
        throw new Error("Authorization deadline must be in the future");
    }

    if (deadline > invoice.expiry) {
        throw new Error("Authorization deadline cannot exceed invoice expiry");
    }

    const payLinkReader = new Contract(
        getAddress(config.payLinkAddress),
        PAYLINK_ABI,
        provider,
    );

    const token = getAddress(
        await payLinkReader
            .getFunction("paymentToken")
            .staticCall() as string,
    );

    if (token !== getAddress(config.tokenAddress)) {
        throw new Error(
            "Configured token address does not match PayLink paymentToken",
        );
    }

    const nonce = await payLinkReader
        .getFunction("nonces")
        .staticCall(payer) as bigint;

    const authorization: PaymentAuthorization = {
        payer,
        invoiceId,
        merchant: invoice.merchant,
        token,
        amount: invoice.amount,
        nonce,
        deadline,
    };

    const domain = createPaymentDomain(config);

    const signature = await customer.signTypedData(
        domain,
        paymentTypes,
        authorization,
    );

    const recoveredSigner = getAddress(
        verifyTypedData(domain, paymentTypes, authorization, signature),
    );

    if (recoveredSigner !== payer) {
        throw new Error("Local signature verification failed");
    }

    return { authorization, signature };
}
