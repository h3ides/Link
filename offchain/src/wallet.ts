import {
    BrowserProvider,
    getAddress,
    type JsonRpcSigner,
} from "ethers";
import type { PublicConfig } from "./publicConfig.js";

interface Eip1193Provider {
    request(args: {
        method: string;
        params?: unknown[];
    }): Promise<unknown>;

    on(
        event: string,
        listener: (...args: unknown[]) => void,
    ): void;

    removeListener(
        event: string,
        listener: (...args: unknown[]) => void,
    ): void;
}

declare global {
    interface Window {
        ethereum?: Eip1193Provider;
    }
}

export async function connectWallet(
    config: PublicConfig,
): Promise<{
    provider: BrowserProvider;
    signer: JsonRpcSigner;
    address: string;
}> {
    const ethereum = window.ethereum;

    if (!ethereum) {
        throw new Error("No compatible wallet detected");
    }

    const provider = new BrowserProvider(ethereum);

    await provider.send("eth_requestAccounts", []);

    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(config.chainId)) {
        throw new Error(
            `Wrong network: expected ${config.chainId}, got ${network.chainId}`,
        );
    }

    const signer = await provider.getSigner();

    const address = getAddress(await signer.getAddress());

    return { provider, signer, address };
}
export async function getConnectedWallet(
    config: PublicConfig,
): Promise<{
    provider: BrowserProvider;
    signer: JsonRpcSigner;
    address: string;
} | undefined> {
    const ethereum = window.ethereum;

    if (!ethereum) {
        return undefined;
    }

    // Check existing permission without opening a wallet popup.
    const accounts = await ethereum.request({
        method: "eth_accounts",
    });

    if (!Array.isArray(accounts) || accounts.length === 0) {
        return undefined;
    }

    const provider = new BrowserProvider(ethereum);
    const network = await provider.getNetwork();

    if (network.chainId !== BigInt(config.chainId)) {
        throw new Error(
            `Wrong network: expected ${config.chainId}, got ${network.chainId}`,
        );
    }

    const signer = await provider.getSigner(accounts[0] as string);
    const address = getAddress(await signer.getAddress());

    return { provider, signer, address };
}

export interface WalletEventHandlers {
    onAccountsChanged: (accounts: string[]) => void;
    onChainChanged: (chainId: bigint) => void;
    onDisconnect: () => void;
}

export function subscribeToWalletEvents(
    ethereum: Eip1193Provider,
    handlers: WalletEventHandlers,
 ): () => void {

    const accountsChanged = (...args: unknown[]) => {
        const accounts = args[0] as string[];

        if (accounts.length === 0) {
            handlers.onAccountsChanged([]);
            return;
        }

        handlers.onAccountsChanged(
            accounts.map((account) => getAddress(account)),
        );
    };

    const chainChanged = (...args: unknown[]) => {
        const chainId = BigInt(args[0] as string);

        handlers.onChainChanged(chainId);
    };

    const disconnect = () => {
        handlers.onDisconnect();
    };

    ethereum.on("accountsChanged", accountsChanged);
    ethereum.on("chainChanged", chainChanged);
    ethereum.on("disconnect", disconnect);

    // Return cleanup function to remove listeners.
    return () => {
        ethereum.removeListener("accountsChanged", accountsChanged);
        ethereum.removeListener("chainChanged", chainChanged);
        ethereum.removeListener("disconnect", disconnect);
    };
}