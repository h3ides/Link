
import {
    Contract,
    JsonRpcProvider,
    formatUnits,
    hexlify,
    keccak256,
    parseUnits,
    randomBytes,
    toUtf8Bytes,
} from "ethers";

import { createPublicConfig } from "../src/publicConfig.js";
import {
    connectWallet,
    subscribeToWalletEvents,
} from "../src/wallet.js";
import { createInvoice,cancelInvoice } from "../src/invoiceWriter.js";
import { getInvoice, InvoiceStatus } from "../src/invoice.js";
import { getMerchantInvoices } from "../src/invoiceHistory.js";
import { loadTokenMetadata } from "../src/tokenMetadata.js";

const config = createPublicConfig({
    RPC_URL: import.meta.env.VITE_RPC_URL,
    CHAIN_ID: import.meta.env.VITE_CHAIN_ID,
    PAYLINK_ADDRESS: import.meta.env.VITE_PAYLINK_ADDRESS,
    TOKEN_ADDRESS: import.meta.env.VITE_TOKEN_ADDRESS,
    PAYLINK_DEPLOYMENT_BLOCK:import.meta.env.VITE_PAYLINK_DEPLOYMENT_BLOCK,
    EXPLORER_TX_BASE_URL:import.meta.env.VITE_EXPLORER_TX_BASE_URL,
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

app.innerHTML = `
    <main>
        <h1>PayLink</h1>
        <h2>Merchant dashboard</h2>

        <p>Network: ${config.networkName} (${config.chainId})</p>


        <button id="connect-wallet" type="button">
            Connect wallet
        </button>
        <button id="disconnect-wallet" type="button" hidden>
            Disconnect wallet
        </button>

        <p id="wallet-status">Wallet not connected</p>
        <p id="merchant-address"></p>

        <section id="invoice-section" hidden>
            <hr />
            <h2>Create invoice</h2>

            <form id="invoice-form">
                <label for="amount">Amount</label>
                <input
                    id="amount"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="10.00"
                    required
                />

                <p id="token-decimals"></p>

                <label for="expiry">Expiry</label>
                <input
                    id="expiry"
                    type="datetime-local"
                    required
                />

                <label for="description">Payment description</label>
                <textarea
                    id="description"
                    maxlength="500"
                    rows="3"
                    placeholder="Describe what this payment is for"
                    required
                ></textarea>

                <button id="create-invoice" type="submit">
                    Create invoice
                </button>
            </form>

            <p id="invoice-status"></p>
            <p id="invoice-id"></p>
            <p id="transaction-hash"></p>

            <label for="customer-link">Customer payment link</label>
            <input id="customer-link" type="text" readonly />

            <button id="copy-link" type="button" disabled>
                Copy payment link
            </button>

            <hr />

            <h2>Invoice history</h2>
            <p id="history-status">Connect your wallet to view invoices.</p>

            <div style="overflow-x: auto;">
                <table>
                    <thead>
                        <tr>
                            <th>Invoice ID</th>
                            <th>Description</th>
                            <th>Amount</th>
                            <th>Created</th>
                            <th>Expires</th>
                            <th>Status</th>
                            <th>Payment Link</th>
                            <th>Transaction</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody id="invoice-history-body"></tbody>
                </table>
            </div>
        </section>
        <p><a href="/">Back to PayLink home</a></p>
    </main>
`;

const connectButton =
    document.querySelector<HTMLButtonElement>("#connect-wallet")!;

const disconnectButton =
    document.querySelector<HTMLButtonElement>(
        "#disconnect-wallet",
    )!;

const statusElement =
    document.querySelector<HTMLParagraphElement>("#wallet-status")!;

const addressElement =
    document.querySelector<HTMLParagraphElement>("#merchant-address")!;

const invoiceSection =
    document.querySelector<HTMLElement>("#invoice-section")!;

const invoiceForm =
    document.querySelector<HTMLFormElement>("#invoice-form")!;

const amountInput =
    document.querySelector<HTMLInputElement>("#amount")!;

const expiryInput =
    document.querySelector<HTMLInputElement>("#expiry")!;

const descriptionInput =
    document.querySelector<HTMLTextAreaElement>("#description")!;

const decimalsElement =
    document.querySelector<HTMLParagraphElement>("#token-decimals")!;

const invoiceStatus =
    document.querySelector<HTMLParagraphElement>("#invoice-status")!;

const invoiceIdElement =
    document.querySelector<HTMLParagraphElement>("#invoice-id")!;

const transactionElement =
    document.querySelector<HTMLParagraphElement>("#transaction-hash")!;

const customerLinkInput =
    document.querySelector<HTMLInputElement>("#customer-link")!;

const copyButton =
    document.querySelector<HTMLButtonElement>("#copy-link")!;

const historyStatus =
    document.querySelector<HTMLParagraphElement>("#history-status")!;

const historyBody =
    document.querySelector<HTMLTableSectionElement>(
        "#invoice-history-body",
    )!;

const ERC20_ABI = [
    "function decimals() view returns (uint8)",
];

let activeWallet:
    Awaited<ReturnType<typeof connectWallet>> | undefined;

let tokenDecimals: number | undefined;
let tokenSymbol = config.tokenSymbol;
let tokenName = config.tokenName;


let unsubscribe: (() => void) | undefined;

function localDateTimeValue(date: Date): string {
    const localDate = new Date(
        date.getTime() - date.getTimezoneOffset() * 60_000,
    );

    return localDate.toISOString().slice(0, 16);
}

function clearConnection(message: string): void {
    unsubscribe?.();
    unsubscribe = undefined;

    activeWallet = undefined;
    tokenDecimals = undefined;

    addressElement.textContent = "";
    invoiceSection.hidden = true;

    connectButton.disabled = false;
    connectButton.textContent = "Connect wallet";
    disconnectButton.hidden = true;

    statusElement.textContent = message;
}


async function loadMerchantTokenMetadata(
    provider: Awaited<ReturnType<typeof connectWallet>>["provider"],
) {
    return loadTokenMetadata(
        config.tokenAddress,
        provider,
        {
            name: config.tokenName,
            symbol: config.tokenSymbol,
            decimals: config.tokenDecimals,
        },
    );
}
///
// const invoiceDescriptions = new Map<string, string>();
type InvoiceMetadata = {
    description: string;
    customerUrl: string;
};

const INVOICE_METADATA_KEY = "paylink-invoice-metadata";

function loadInvoiceMetadata(): Record<string, InvoiceMetadata> {
    try {
        const stored = localStorage.getItem(INVOICE_METADATA_KEY);

        if (!stored) return {};

        const parsed: unknown = JSON.parse(stored);

        if (
            typeof parsed !== "object" ||
            parsed === null ||
            Array.isArray(parsed)
        ) {
            return {};
        }

        return parsed as Record<string, InvoiceMetadata>;
    } catch {
        return {};
    }
}

function saveInvoiceMetadata(
    metadata: Record<string, InvoiceMetadata>,
): void {
    try {
        localStorage.setItem(
            INVOICE_METADATA_KEY,
            JSON.stringify(metadata),
        );
    } catch (error) {
        console.warn("Unable to save invoice metadata:", error);
    }
}

const invoiceMetadata = loadInvoiceMetadata();
///
////

async function refreshInvoiceHistory(): Promise<void> {
    if (!activeWallet || tokenDecimals === undefined) {
        historyStatus.textContent = "Connect your wallet to view invoices.";
        historyBody.replaceChildren();
        return;
    }

    historyStatus.textContent = "Loading invoice history...";
    historyBody.replaceChildren();

    try {
        const invoices = await getMerchantInvoices(
            readProvider,
            config.payLinkAddress,
            activeWallet.address,
            config.payLinkDeploymentBlock,
        );

        if (invoices.length === 0) {
            historyStatus.textContent = "No invoices found.";
            return;
        }

        for (const item of invoices) {
            const row = document.createElement("tr");

            

            const metadata =
                invoiceMetadata[item.invoiceId.toLowerCase()];

            const description =
                metadata?.description ?? "Description unavailable";

            const values = [
                `${item.invoiceId.slice(0, 10)}...`,
                description,
                `${formatUnits(item.invoice.amount, tokenDecimals)} ${tokenSymbol}`,
                new Date(item.createdAt * 1000).toLocaleString(),
                new Date(
                    Number(item.invoice.expiry) * 1000,
                ).toLocaleString(),
                item.status,
            ];

            for (const value of values) {
                const cell = document.createElement("td");
                cell.textContent = value;
                row.appendChild(cell);
            }

///
            const paymentPageCell = document.createElement("td");

            if (metadata?.customerUrl) {
                const paymentPageLink = document.createElement("a");

                paymentPageLink.textContent = "Open payment page";
                paymentPageLink.href = metadata.customerUrl;
                paymentPageLink.target = "_blank";
                paymentPageLink.rel = "noopener noreferrer";

                paymentPageCell.appendChild(paymentPageLink);
            } else {
                paymentPageCell.textContent = "Unavailable";
            }

            row.appendChild(paymentPageCell);
///


            const transactionCell = document.createElement("td");
            const transactionLink = document.createElement("a");

            transactionLink.textContent =
                `${item.transactionHash.slice(0, 10)}...`;



            transactionLink.href =
                `${config.explorerTxBaseUrl}${item.transactionHash}`;

            transactionLink.target = "_blank";
            transactionLink.rel = "noopener noreferrer";


            
            ///
            transactionCell.appendChild(transactionLink);
            row.appendChild(transactionCell);

            // Actions column
            const actionsCell = document.createElement("td");

            if (item.status === "Open") {
                const cancelButton = document.createElement("button");

                cancelButton.type = "button";
                cancelButton.textContent = "Cancel";
                cancelButton.className = "button-danger";

                cancelButton.addEventListener("click", async () => {
                    if (!activeWallet) {
                        historyStatus.textContent = "Reconnect your wallet first.";
                        return;
                    }

                    const confirmed = window.confirm(
                        "Cancel this invoice? The customer will no longer be able to pay it.",
                    );

                    if (!confirmed) return;

                    cancelButton.disabled = true;
                    cancelButton.textContent = "Cancelling...";

                    try {
                        // Recheck the current on-chain invoice status.
                        const currentInvoice = await getInvoice(
                            readProvider,
                            config.payLinkAddress,
                            activeWallet.address,
                            item.invoiceId,
                        );

                        if (currentInvoice.status !== InvoiceStatus.Open) {
                            throw new Error(
                                "This invoice is no longer open. Refreshing history.",
                            );
                        }

                        historyStatus.textContent =
                            "Please confirm cancellation in your wallet...";

                        const receipt = await cancelInvoice(
                            activeWallet.signer,
                            {
                                payLinkAddress: config.payLinkAddress,
                                chainId: config.chainId,
                                invoiceId: item.invoiceId,
                            },
                        );

                        // Verify the confirmed transaction against Network.
                        const updatedInvoice = await getInvoice(
                            readProvider,
                            config.payLinkAddress,
                            activeWallet.address,
                            item.invoiceId,
                        );

                        if (updatedInvoice.status !== InvoiceStatus.Cancelled) {
                            throw new Error(
                                "Cancellation transaction confirmed, but invoice status verification failed.",
                            );
                        }

                        historyStatus.textContent =
                            `Invoice cancelled. Transaction: ${receipt.hash}`;

                        await refreshInvoiceHistory();

                    } catch (error) {
                        historyStatus.textContent =
                            error instanceof Error
                                ? error.message
                                : "Invoice cancellation failed.";

                        cancelButton.disabled = false;
                        cancelButton.textContent = "Cancel";
                    }
                });

                actionsCell.appendChild(cancelButton);
            } else {
                actionsCell.textContent = "—";
            }

            row.appendChild(actionsCell);
            historyBody.appendChild(row);
            ///
        }

        historyStatus.textContent =
            `${invoices.length} invoice(s) found.`;
    } catch (error) {
        historyStatus.textContent =
            error instanceof Error
                ? `Unable to load invoice history: ${error.message}`
                : "Unable to load invoice history.";
    }
}
///////
connectButton.addEventListener("click", async () => {
    connectButton.disabled = true;
    statusElement.textContent = "Connecting wallet...";

    try {
        const wallet = await connectWallet(config);

        const metadata = await loadMerchantTokenMetadata(wallet.provider);

        activeWallet = wallet;
        tokenDecimals = metadata.decimals;
        tokenSymbol = metadata.symbol;
        tokenName = metadata.name;

        addressElement.textContent =
            `Merchant address: ${wallet.address}`;

        statusElement.textContent = "Wallet connected";
        

        decimalsElement.textContent =
            `Payment token: ${tokenName} (${tokenSymbol})`

        expiryInput.value = localDateTimeValue(
            new Date(Date.now() + 24 * 60 * 60 * 1000),
        );

        invoiceSection.hidden = false;

        connectButton.textContent = "Reconnect wallet";
        disconnectButton.hidden = false;
        await refreshInvoiceHistory();

        unsubscribe?.();

        unsubscribe = subscribeToWalletEvents(
            window.ethereum!,
            {
                onAccountsChanged: (accounts) => {
                    if (accounts.length === 0) {
                        clearConnection("Wallet disconnected");
                    } else {
                        clearConnection(
                            "Account changed. Reconnect to continue.",
                        );
                    }
                },

                onChainChanged: () => {
                    clearConnection(
                        "Network changed. Reconnect to continue.",
                    );
                },

                onDisconnect: () => {
                    clearConnection("Wallet disconnected");
                },
            },
        );
    } catch (error) {
        statusElement.textContent =
            error instanceof Error
                ? error.message
                : "Wallet connection failed";

        connectButton.disabled = false;
    }
});
disconnectButton.addEventListener("click", () => {
    clearConnection("Disconnected from PayLink.");
});

invoiceForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!activeWallet || tokenDecimals === undefined) {
        invoiceStatus.textContent = "Connect your wallet first.";
        return;
    }

    const submitButton =
        document.querySelector<HTMLButtonElement>("#create-invoice")!;

    submitButton.disabled = true;

    invoiceStatus.textContent = "Preparing invoice...";
    invoiceIdElement.textContent = "";
    transactionElement.textContent = "";
    customerLinkInput.value = "";
    copyButton.disabled = true;

    try {
        const merchant = activeWallet;
        const amountText = amountInput.value.trim();
        const description = descriptionInput.value.trim();

        if (!description) {
            throw new Error("Payment description is required");
        }

        const amount = parseUnits(amountText, tokenDecimals);

        if (amount <= 0n) {
            throw new Error("Amount must be greater than zero");
        }

        const expiryMilliseconds = new Date(
            expiryInput.value,
        ).getTime();

        if (!Number.isFinite(expiryMilliseconds)) {
            throw new Error("Invalid expiry date");
        }

        const expiry = BigInt(
            Math.floor(expiryMilliseconds / 1000),
        );

        const invoiceId = hexlify(randomBytes(32));

        const detailsHash = keccak256(
            toUtf8Bytes(description),
        );

        invoiceStatus.textContent =
            "Please confirm the invoice transaction in your wallet...";

        const receipt = await createInvoice(
            merchant.signer,
            {
                payLinkAddress: config.payLinkAddress,
                chainId: config.chainId,
                invoiceId,
                amount,
                expiry,
                detailsHash,
            },
        );

        transactionElement.textContent =
            `Transaction: ${receipt.hash}`;

        invoiceStatus.textContent =
            "Transaction confirmed. Verifying invoice...";

        const savedInvoice = await getInvoice(
            readProvider,
            config.payLinkAddress,
            merchant.address,
            invoiceId,
        );
        // invoiceDescriptions.set(invoiceId, description);

        //     await refreshInvoiceHistory();

        if (
            savedInvoice.merchant !== merchant.address ||
            savedInvoice.amount !== amount ||
            savedInvoice.expiry !== expiry ||
            savedInvoice.detailsHash.toLowerCase() !==
                detailsHash.toLowerCase() ||
            savedInvoice.status !== InvoiceStatus.Open
        ) {
            throw new Error(
                "Invoice was created, but read-back verification failed",
            );
        }

        const customerUrl = new URL(
            "/pay",
            window.location.origin,
        );

        customerUrl.searchParams.set(
            "merchant",
            merchant.address,
        );

        customerUrl.searchParams.set(
            "invoiceId",
            invoiceId,
        );

        customerUrl.searchParams.set(
            "details",
            description,
        );
        ///
        invoiceMetadata[invoiceId.toLowerCase()] = {
            description,
            customerUrl: customerUrl.toString(),
        };

        saveInvoiceMetadata(invoiceMetadata);
        ///
        invoiceIdElement.textContent =
            `Invoice ID: ${invoiceId}`;

        customerLinkInput.value = customerUrl.toString();

        copyButton.disabled = false;

        invoiceStatus.textContent =
            `Invoice created and verified. Amount: ${
                formatUnits(savedInvoice.amount, tokenDecimals)
            }`;

        await refreshInvoiceHistory();

    } catch (error) {
        invoiceStatus.textContent =
            error instanceof Error
                ? error.message
                : "Invoice creation failed";
    } finally {
        submitButton.disabled = false;
    }


});

copyButton.addEventListener("click", async () => {
    if (!customerLinkInput.value) {
        return;
    }

    try {
        await navigator.clipboard.writeText(
            customerLinkInput.value,
        );

        invoiceStatus.textContent = "Payment link copied.";
    } catch {
        customerLinkInput.select();
        invoiceStatus.textContent =
            "Copy failed. Select and copy the link manually.";
    }
});
