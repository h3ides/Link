import {
    Contract,
    getAddress,
    type Provider,
} from "ethers";

import {
    getInvoice,
    InvoiceStatus,
    type Invoice,
} from "./invoice.js";

const PAYLINK_EVENTS_ABI = [
    "event InvoiceCreated(address indexed merchant, bytes32 indexed invoiceId, uint256 amount, uint256 expiry, bytes32 detailsHash)",
    "event PaymentSettled(address indexed payer, address indexed merchant, bytes32 indexed invoiceId, uint256 amount, address relayer)",
];

export type InvoiceDisplayStatus =
    | "Open"
    | "Paid"
    | "Cancelled"
    | "Expired";

export interface InvoiceHistoryItem {
    invoiceId: string;
    invoice: Invoice;
    status: InvoiceDisplayStatus;
    blockNumber: number;
    createdAt: number;
    transactionHash: string;
}

export interface CustomerPaymentHistoryItem {
    invoiceId: string;
    merchant: string;
    invoice: Invoice;
    status: InvoiceDisplayStatus;
    amount: bigint;
    blockNumber: number;
    paidAt: number;
    transactionHash: string;
}

export async function getMerchantInvoices(
    provider: Provider,
    payLinkAddress: string,
    merchant: string,
    deploymentBlock: number,
): Promise<InvoiceHistoryItem[]> {
    const normalizedMerchant = getAddress(merchant);

    if (
        !Number.isSafeInteger(deploymentBlock) ||
        deploymentBlock < 0
    ) {
        throw new Error("Invalid PayLink deployment block");
    }

    const payLink = new Contract(
        getAddress(payLinkAddress),
        PAYLINK_EVENTS_ABI,
        provider,
    );

    const latestBlock = await provider.getBlock("latest");

    if (!latestBlock) {
        throw new Error("Unable to retrieve latest block");
    }

    if (deploymentBlock > latestBlock.number) {
        throw new Error("Deployment block is ahead of the latest block");
    }

const filter = payLink.filters.InvoiceCreated(normalizedMerchant);
const LOG_QUERY_CHUNK_SIZE = 10;

// POC: only inspect the most recent 500 blocks.
const RECENT_BLOCK_WINDOW = 500;

const MAX_RETRIES = 5;

const scanFromBlock = Math.max(
    deploymentBlock,
    latestBlock.number - RECENT_BLOCK_WINDOW + 1,
);

const logs: Awaited<ReturnType<typeof payLink.queryFilter>> = [];

async function queryWithRetry(
    fromBlock: number,
    toBlock: number,
) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await payLink.queryFilter(
                filter,
                fromBlock,
                toBlock,
            );
        } catch (error) {
            const message =
                error instanceof Error
                    ? error.message
                    : String(error);

            const rateLimited =
                message.includes("429") ||
                message.toLowerCase().includes(
                    "compute units per second",
                );

            if (!rateLimited || attempt >= MAX_RETRIES) {
                throw error;
            }

            const delayMs = 1000 * 2 ** attempt;

            console.warn(
                `RPC rate limit. Retrying in ${delayMs}ms`,
            );

            await new Promise((resolve) =>
                setTimeout(resolve, delayMs),
            );
        }
    }
}

for (
    let fromBlock = scanFromBlock;
    fromBlock <= latestBlock.number;
    fromBlock += LOG_QUERY_CHUNK_SIZE
) {
    const toBlock = Math.min(
        fromBlock + LOG_QUERY_CHUNK_SIZE - 1,
        latestBlock.number,
    );

    const chunkLogs = await queryWithRetry(
        fromBlock,
        toBlock,
    );

    logs.push(...chunkLogs);
}

    const blockNumbers = [
        ...new Set(logs.map((log) => log.blockNumber)),
    ];

    const blocks = await Promise.all(
        blockNumbers.map(async (blockNumber) => {
            const block = await provider.getBlock(blockNumber);

            if (!block) {
                throw new Error(
                    `Unable to retrieve block ${blockNumber}`,
                );
            }

            return [blockNumber, block.timestamp] as const;
        }),
    );

    const timestamps = new Map(blocks);

    const invoices = await Promise.all(
        logs.map(async (log) => {
            if (!("args" in log)) {
                throw new Error("InvoiceCreated log has no decoded arguments");
            }

            const invoiceId = log.args.invoiceId as string;

            const invoice = await getInvoice(
                provider,
                payLinkAddress,
                normalizedMerchant,
                invoiceId,
            );

            let status: InvoiceDisplayStatus;

            switch (invoice.status) {
                case InvoiceStatus.Paid:
                    status = "Paid";
                    break;

                case InvoiceStatus.Cancelled:
                    status = "Cancelled";
                    break;

                case InvoiceStatus.Open:
                    status =
                        invoice.expiry <= BigInt(latestBlock.timestamp)
                            ? "Expired"
                            : "Open";
                    break;

                default:
                    throw new Error(
                        `Unexpected status for invoice ${invoiceId}`,
                    );
            }

            const createdAt = timestamps.get(log.blockNumber);

            if (createdAt === undefined) {
                throw new Error(
                    `Missing timestamp for block ${log.blockNumber}`,
                );
            }

            return {
                invoiceId,
                invoice,
                status,
                blockNumber: log.blockNumber,
                createdAt,
                transactionHash: log.transactionHash,
            };
        }),
    );

    return invoices.sort(
        (a, b) => b.blockNumber - a.blockNumber,
    );
}
    export async function getCustomerPayments(
        provider: Provider,
        payLinkAddress: string,
        customer: string,
        deploymentBlock: number,
     ): Promise<CustomerPaymentHistoryItem[]> {
        const normalizedCustomer = getAddress(customer);

        if (
            !Number.isSafeInteger(deploymentBlock) ||
            deploymentBlock < 0
        ) {
            throw new Error("Invalid PayLink deployment block");
        }

        const payLink = new Contract(
            getAddress(payLinkAddress),
            PAYLINK_EVENTS_ABI,
            provider,
        );

        const latestBlock = await provider.getBlock("latest");

        if (!latestBlock) {
            throw new Error("Unable to retrieve latest block");
        }

        if (deploymentBlock > latestBlock.number) {
            throw new Error("Deployment block is ahead of the latest block");
        }

        const LOG_QUERY_CHUNK_SIZE = 10;
        const RECENT_BLOCK_WINDOW = 500;
        const MAX_RETRIES = 5;

        const scanFromBlock = Math.max(
            deploymentBlock,
            latestBlock.number - RECENT_BLOCK_WINDOW + 1,
        );

        // Filter at the RPC level by the indexed payer address.
        const filter = payLink.filters.PaymentSettled(
            normalizedCustomer,
        );

        const logs: Awaited<
            ReturnType<typeof payLink.queryFilter>
        > = [];

        async function queryWithRetry(
            fromBlock: number,
            toBlock: number,
        ) {
            for (let attempt = 0; ; attempt++) {
                try {
                    return await payLink.queryFilter(
                        filter,
                        fromBlock,
                        toBlock,
                    );
                } catch (error) {
                    const message =
                        error instanceof Error
                            ? error.message
                            : String(error);

                    const rateLimited =
                        message.includes("429") ||
                        message.toLowerCase().includes(
                            "compute units per second",
                        );

                    if (!rateLimited || attempt >= MAX_RETRIES) {
                        throw error;
                    }

                    const delayMs = 1000 * 2 ** attempt;

                    console.warn(
                        `RPC rate limit. Retrying in ${delayMs}ms`,
                    );

                    await new Promise((resolve) =>
                        setTimeout(resolve, delayMs),
                    );
                }
            }
        }

        // Sequential 10-block queries; never scan the full chain.
        for (
            let fromBlock = scanFromBlock;
            fromBlock <= latestBlock.number;
            fromBlock += LOG_QUERY_CHUNK_SIZE
        ) {
            const toBlock = Math.min(
                fromBlock + LOG_QUERY_CHUNK_SIZE - 1,
                latestBlock.number,
            );

            const chunkLogs = await queryWithRetry(
                fromBlock,
                toBlock,
            );

            logs.push(...chunkLogs);
        }

        const payments: CustomerPaymentHistoryItem[] = [];

        // Sequential reads avoid creating a burst of RPC requests.
        for (const log of logs) {
            if (!("args" in log)) {
                throw new Error(
                    "PaymentSettled log has no decoded arguments",
                );
            }

            const merchant = getAddress(
                log.args.merchant as string,
            );

            const invoiceId = log.args.invoiceId as string;
            const amount = log.args.amount as bigint;

            const invoice = await getInvoice(
                provider,
                payLinkAddress,
                merchant,
                invoiceId,
            );

            if (invoice.amount !== amount) {
                throw new Error(
                    `Settlement amount mismatch for invoice ${invoiceId}`,
                );
            }

            let status: InvoiceDisplayStatus;

            switch (invoice.status) {
                case InvoiceStatus.Paid:
                    status = "Paid";
                    break;

                case InvoiceStatus.Cancelled:
                    status = "Cancelled";
                    break;

                case InvoiceStatus.Open:
                    status =
                        invoice.expiry <= BigInt(latestBlock.timestamp)
                            ? "Expired"
                            : "Open";
                    break;

                default:
                    throw new Error(
                        `Unexpected status for invoice ${invoiceId}`,
                    );
            }

            const block = await provider.getBlock(log.blockNumber);

            if (!block) {
                throw new Error(
                    `Unable to retrieve block ${log.blockNumber}`,
                );
            }

            payments.push({
                invoiceId,
                merchant,
                invoice,
                status,
                amount,
                blockNumber: log.blockNumber,
                paidAt: block.timestamp,
                transactionHash: log.transactionHash,
            });
        }

        return payments.sort(
            (a, b) => b.blockNumber - a.blockNumber,
        );
    }



