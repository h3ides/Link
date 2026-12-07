import {
    Contract,
    JsonRpcProvider,
    formatUnits,
    getAddress,
    isHexString,
    keccak256,
    toUtf8Bytes,
} from "ethers";

import { createPublicConfig } from "../src/publicConfig.js";
import {
    connectWallet,
    subscribeToWalletEvents,
} from "../src/wallet.js";
import { getCustomerPayments } from "../src/invoiceHistory.js";
import { loadTokenMetadata } from "../src/tokenMetadata.js";

const config = createPublicConfig({
    RPC_URL: import.meta.env.VITE_RPC_URL,
    CHAIN_ID: import.meta.env.VITE_CHAIN_ID,
    PAYLINK_ADDRESS: import.meta.env.VITE_PAYLINK_ADDRESS,
    TOKEN_ADDRESS: import.meta.env.VITE_TOKEN_ADDRESS,
    PAYLINK_DEPLOYMENT_BLOCK:
        import.meta.env.VITE_PAYLINK_DEPLOYMENT_BLOCK,
    EXPLORER_TX_BASE_URL:
        import.meta.env.VITE_EXPLORER_TX_BASE_URL,
    NETWORK_NAME: import.meta.env.VITE_NETWORK_NAME,
    TOKEN_NAME: import.meta.env.VITE_TOKEN_NAME,
    TOKEN_SYMBOL: import.meta.env.VITE_TOKEN_SYMBOL,
    TOKEN_DECIMALS: import.meta.env.VITE_TOKEN_DECIMALS,    
});

const readProvider = new JsonRpcProvider(
    config.rpcUrl,
    config.chainId,
);

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
    throw new Error("Application root element not found");
}

const CUSTOMER_METADATA_KEY = "paylink-customer-metadata";

type CustomerMetadata = {
    description: string;
};

const ERC20_ABI = [
    "function decimals() view returns (uint8)",
];

app.innerHTML = `
    <main>
        <h1>PayLink</h1>
        <h2>Customer dashboard</h2>

        <p>Network: ${config.networkName} (${config.chainId})</p>

        <button id="connect-wallet" type="button">
            Connect wallet
        </button>
        <button id="disconnect-wallet" type="button" hidden>
            Disconnect wallet
        </button>

        <p id="wallet-status">Wallet not connected</p>
        <p id="customer-address"></p>

        <hr />

        <nav>
            <button id="link-tab" type="button">
                Payment link
            </button>

            <button id="history-tab" type="button">
                Payment history
            </button>
        </nav>

        <section id="link-section">
            <h3>Open a payment link</h3>

            <form id="link-form">
                <label for="payment-link">
                    Paste your PayLink URL
                </label>

                <input
                    id="payment-link"
                    type="url"
                    placeholder="https://example.com/pay?merchant=..."
                    required
                    style="width: 100%; max-width: 600px;"
                />

                <button type="submit">
                    Open payment
                </button>
            </form>

            <p id="link-status"></p>
        </section>

        <section id="history-section" hidden>
            <h3>Your payment history</h3>

            <p id="history-status">
                Connect your wallet to view your payments.
            </p>

            <div style="overflow-x: auto;">
                <table>
                    <thead>
                        <tr>
                            <th>Merchant</th>
                            <th>Invoice ID</th>
                            <th>Description</th>
                            <th>Amount</th>
                            <th>Status</th>
                            <th>Paid at</th>
                            <th>Transaction</th>
                        </tr>
                    </thead>

                    <tbody id="history-body"></tbody>
                </table>
            </div>

            <p>
                History covers the most recent 500 ${config.networkName} blocks.
            </p>
        </section>

        <hr />

        <p>
            <a href="/">Back to PayLink home</a>
        </p>
    </main>
`;

const connectButton =
    document.querySelector<HTMLButtonElement>(
        "#connect-wallet",
    )!;
const disconnectButton =
    document.querySelector<HTMLButtonElement>(
        "#disconnect-wallet",
    )!;
const walletStatus =
    document.querySelector<HTMLParagraphElement>(
        "#wallet-status",
    )!;

const addressElement =
    document.querySelector<HTMLParagraphElement>(
        "#customer-address",
    )!;

const linkTab =
    document.querySelector<HTMLButtonElement>(
        "#link-tab",
    )!;

const historyTab =
    document.querySelector<HTMLButtonElement>(
        "#history-tab",
    )!;

const linkSection =
    document.querySelector<HTMLElement>(
        "#link-section",
    )!;

const historySection =
    document.querySelector<HTMLElement>(
        "#history-section",
    )!;

const linkForm =
    document.querySelector<HTMLFormElement>(
        "#link-form",
    )!;

const paymentLinkInput =
    document.querySelector<HTMLInputElement>(
        "#payment-link",
    )!;

const linkStatus =
    document.querySelector<HTMLParagraphElement>(
        "#link-status",
    )!;

const historyStatus =
    document.querySelector<HTMLParagraphElement>(
        "#history-status",
    )!;

const historyBody =
    document.querySelector<HTMLTableSectionElement>(
        "#history-body",
    )!;

let activeWallet:
    Awaited<ReturnType<typeof connectWallet>> | undefined;

let tokenDecimals: number | undefined;
let tokenSymbol = config.tokenSymbol;
let unsubscribe: (() => void) | undefined;

function showTab(tab: "link" | "history"): void {
    const showHistory = tab === "history";

    linkSection.hidden = showHistory;
    historySection.hidden = !showHistory;

    linkTab.disabled = !showHistory;
    historyTab.disabled = showHistory;

    if (showHistory && activeWallet) {
        void refreshCustomerHistory();
    }
}

function clearWallet(message: string): void {
    unsubscribe?.();
    unsubscribe = undefined;

    activeWallet = undefined;
    tokenDecimals = undefined;

    addressElement.textContent = "";
    connectButton.disabled = false;
    connectButton.textContent = "Connect wallet";
    disconnectButton.hidden = true;

    walletStatus.textContent = message;

    historyBody.replaceChildren();
    historyStatus.textContent =
        "Connect your wallet to view your payments.";
}

async function loadCustomerTokenMetadata() {
    return loadTokenMetadata(
        config.tokenAddress,
        readProvider,
        {
            name: config.tokenName,
            symbol: config.tokenSymbol,
            decimals: config.tokenDecimals,
        },
    );
}

function loadCustomerMetadata():
    Record<string, CustomerMetadata> {
    try {
        const stored = localStorage.getItem(
            CUSTOMER_METADATA_KEY,
        );

        if (!stored) {
            return {};
        }

        const parsed: unknown = JSON.parse(stored);

        if (
            typeof parsed !== "object" ||
            parsed === null ||
            Array.isArray(parsed)
        ) {
            return {};
        }

        return parsed as Record<string, CustomerMetadata>;
    } catch {
        return {};
    }
}

function getVerifiedDescription(
    merchant: string,
    invoiceId: string,
    detailsHash: string,
): string {
    const metadata = loadCustomerMetadata();

    const key =
        `${merchant.toLowerCase()}:${invoiceId.toLowerCase()}`;

    const description = metadata[key]?.description;

    if (typeof description !== "string") {
        return "Description unavailable";
    }

    const storedHash = keccak256(
        toUtf8Bytes(description),
    );

    if (
        storedHash.toLowerCase() !==
        detailsHash.toLowerCase()
    ) {
        return "Description unavailable";
    }

    return description;
}

function appendCell(
    row: HTMLTableRowElement,
    value: string,
): void {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.appendChild(cell);
}

async function refreshCustomerHistory(): Promise<void> {
    if (!activeWallet || tokenDecimals === undefined) {
        historyStatus.textContent =
            "Connect your wallet to view your payments.";
        historyBody.replaceChildren();
        return;
    }

    historyStatus.textContent =
        "Loading your payment history...";

    historyBody.replaceChildren();

    try {
        const payments = await getCustomerPayments(
            readProvider,
            config.payLinkAddress,
            activeWallet.address,
            config.payLinkDeploymentBlock,
        );

        if (payments.length === 0) {
            historyStatus.textContent =
                "No payments found in the recent 500-block window.";
            return;
        }

        for (const payment of payments) {
            const row = document.createElement("tr");

            const description = getVerifiedDescription(
                payment.merchant,
                payment.invoiceId,
                payment.invoice.detailsHash,
            );

            appendCell(row, payment.merchant);

            appendCell(
                row,
                `${payment.invoiceId.slice(0, 10)}...`,
            );

            appendCell(row, description);

            appendCell(
                row,
                `${formatUnits(payment.amount, tokenDecimals)} ${tokenSymbol}`
            );

            appendCell(row, payment.status);

            appendCell(
                row,
                new Date(
                    payment.paidAt * 1000,
                ).toLocaleString(),
            );

            const transactionCell =
                document.createElement("td");

            const transactionLink =
                document.createElement("a");

            transactionLink.textContent = "View transaction";
            transactionLink.href =
                `${config.explorerTxBaseUrl}${payment.transactionHash}`;

            transactionLink.target = "_blank";
            transactionLink.rel = "noopener noreferrer";

            transactionCell.appendChild(transactionLink);
            row.appendChild(transactionCell);

            historyBody.appendChild(row);
        }

        historyStatus.textContent =
            `${payments.length} payment(s) found.`;
    } catch (error) {
        historyStatus.textContent =
            error instanceof Error
                ? error.message
                : "Unable to load payment history.";
    }
}

linkTab.addEventListener("click", () => {
    showTab("link");
});

historyTab.addEventListener("click", () => {
    showTab("history");
});

linkForm.addEventListener("submit", (event) => {
    event.preventDefault();

    linkStatus.textContent = "";

    try {
        const rawValue = paymentLinkInput.value.trim();

        const url = new URL(
            rawValue,
            window.location.origin,
        );

        if (url.origin !== window.location.origin) {
            throw new Error(
                "This is not a PayLink payment URL for this site.",
            );
        }

        if (url.pathname !== "/pay") {
            throw new Error(
                "The link must point to a PayLink payment page (/pay).",
            );
        }

        const merchant = url.searchParams.get("merchant");
        const invoiceId = url.searchParams.get("invoiceId");
        const details = url.searchParams.get("details");

        if (!merchant || !invoiceId || !details) {
            throw new Error(
                "The payment link is missing required information.",
            );
        }

        getAddress(merchant);

        if (!isHexString(invoiceId, 32)) {
            throw new Error("The invoice ID is invalid.");
        }

        window.location.assign(
            `${url.pathname}${url.search}`,
        );
    } catch (error) {
        linkStatus.textContent =
            error instanceof Error
                ? error.message
                : "Invalid payment link.";
    }
});

connectButton.addEventListener("click", async () => {
    connectButton.disabled = true;
    walletStatus.textContent = "Connecting wallet...";

    try {
        unsubscribe?.();
        unsubscribe = undefined;

        activeWallet = await connectWallet(config);

        const metadata = await loadCustomerTokenMetadata();
        tokenDecimals = metadata.decimals;
        tokenSymbol = metadata.symbol;

        addressElement.textContent =
            `Customer: ${activeWallet.address}`;

        walletStatus.textContent =
            `Wallet connected to ${config.networkName}.`;

        connectButton.textContent = "Wallet connected";
        disconnectButton.hidden = false;

        if (window.ethereum) {
            unsubscribe = subscribeToWalletEvents(
                window.ethereum,
                {
                    onAccountsChanged: (accounts) => {
                        clearWallet(
                            accounts.length === 0
                                ? "Wallet disconnected."
                                : "Wallet account changed. Reconnect to continue.",
                        );
                    },

                    onChainChanged: () => {
                        clearWallet(
                            `Network changed. Reconnect on ${config.networkName}.`,
                        );
                    },

                    onDisconnect: () => {
                        clearWallet("Wallet disconnected.");
                    },
                },
            );
        }

        if (!historySection.hidden) {
            await refreshCustomerHistory();
        }
    } catch (error) {
        clearWallet(
            error instanceof Error
                ? error.message
                : "Unable to connect wallet.",
        );
    }
});
disconnectButton.addEventListener("click", () => {
    clearWallet("Disconnected from PayLink.");
});

showTab("link");
