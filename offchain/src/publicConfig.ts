
import { getAddress } from "ethers";

export interface PublicConfig {
    rpcUrl: string;
    chainId: number;
    payLinkAddress: string;
    tokenAddress: string;
    payLinkDeploymentBlock: number;
    explorerTxBaseUrl: string;
}

export function createPublicConfig(
    env: Record<string, string | undefined>,
): PublicConfig {
    function required(name: string): string {
        const value = env[name]?.trim();

        if (!value) {
            throw new Error(`Missing public configuration: ${name}`);
        }

        return value;
    }

    const chainId = Number(required("CHAIN_ID"));

    if (!Number.isSafeInteger(chainId) || chainId <= 0) {
        throw new Error("CHAIN_ID must be a positive safe integer");
    }

    const payLinkDeploymentBlock = Number(
        required("PAYLINK_DEPLOYMENT_BLOCK"),
    );

    if (
        !Number.isSafeInteger(payLinkDeploymentBlock) ||
        payLinkDeploymentBlock < 0
    ) {
        throw new Error(
            "PAYLINK_DEPLOYMENT_BLOCK must be a non-negative safe integer",
        );
    }const explorerTxBaseUrl = required("EXPLORER_TX_BASE_URL");

    let explorerUrl: URL;

    try {
        explorerUrl = new URL(explorerTxBaseUrl);
    } catch {
        throw new Error("EXPLORER_TX_BASE_URL must be a valid URL");
    }

    if (
        explorerUrl.protocol !== "https:" ||
        !explorerTxBaseUrl.endsWith("/")
    ) {
        throw new Error(
            "EXPLORER_TX_BASE_URL must be an HTTPS URL ending in /",
        );
    }


    return Object.freeze({
        rpcUrl: required("RPC_URL"),
        chainId,
        payLinkAddress: getAddress(required("PAYLINK_ADDRESS")),
        tokenAddress: getAddress(required("TOKEN_ADDRESS")),
        payLinkDeploymentBlock,
        explorerTxBaseUrl,
    });
}
