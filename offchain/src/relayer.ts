
import {
    Contract,
    JsonRpcProvider,
    Wallet,
    getAddress,
    type TransactionReceipt,
} from "ethers";

import { serverConfig as config } from "./serverConfig.js";
import type { PaymentAuthorization } from "./signer.js";

const PAYLINK_ABI = [
    "function settlePayment((address payer,bytes32 invoiceId,address merchant,address token,uint256 amount,uint256 nonce,uint256 deadline) auth,bytes signature)",
];

const provider = new JsonRpcProvider(
    config.rpcUrl,
    config.chainId,
);

const relayer = new Wallet(
    config.relayerPrivateKey,
    provider,
);

const payLink = new Contract(
    getAddress(config.payLinkAddress),
    PAYLINK_ABI,
    relayer,
);

/**
 * Submits a customer-signed payment authorization to PayLink.
 *
 * The relayer does not construct or modify the authorization.
 * Signature and payment validation remain the contract's responsibility.
 */
export async function relayPayment(
    authorization: PaymentAuthorization,
    signature: string,
): Promise<TransactionReceipt> {
    // Confirm the relayer is connected to the configured network.
    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(config.chainId)) {
        throw new Error(
            `Wrong network: expected ${config.chainId}, got ${network.chainId}`,
        );
    }

    // Submit the customer's authorization unchanged.
    const settlePayment = payLink.getFunction("settlePayment");

    const tx = await settlePayment(
        authorization,
        signature,
    );

    const receipt = await tx.wait();

    if (!receipt || receipt.status !== 1) {
        throw new Error("Payment settlement transaction failed");
    }

    return receipt;
}

/**
 * Releases the provider's resources when the relayer is no longer needed.
 */
export async function closeRelayer(): Promise<void> {
    await provider.destroy();
}
