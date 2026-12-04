import { createServer } from "node:http";
import {
    getAddress,
    isAddress,
    isHexString,
    verifyTypedData,
} from "ethers";

import { serverConfig } from "./serverConfig.js";
import {
    createPaymentDomain,
    paymentTypes,
    type PaymentAuthorization,
} from "./signer.js";
import { relayPayment } from "./relayer.js";

const MAX_BODY_BYTES = 16_384;

function sendJson(
    response: import("node:http").ServerResponse,
    status: number,
    body: Record<string, unknown>,
): void {
    response.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
    });

    response.end(JSON.stringify(body));
}

async function readBody(
    request: import("node:http").IncomingMessage,
): Promise<unknown> {
    let body = "";

    for await (const chunk of request) {
        body += chunk.toString();

        if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) {
            throw new Error("Request body is too large");
        }
    }

    return JSON.parse(body);
}

function parseAuthorization(value: unknown): PaymentAuthorization {
    if (!value || typeof value !== "object") {
        throw new Error("Missing payment authorization");
    }

    const input = value as Record<string, unknown>;

    if (
        typeof input.payer !== "string" ||
        !isAddress(input.payer) ||
        typeof input.merchant !== "string" ||
        !isAddress(input.merchant) ||
        typeof input.token !== "string" ||
        !isAddress(input.token) ||
        typeof input.invoiceId !== "string" ||
        !isHexString(input.invoiceId, 32) ||
        typeof input.amount !== "string" ||
        typeof input.nonce !== "string" ||
        typeof input.deadline !== "string"
    ) {
        throw new Error("Invalid payment authorization fields");
    }

    const amount = BigInt(input.amount);
    const nonce = BigInt(input.nonce);
    const deadline = BigInt(input.deadline);

    if (amount <= 0n || nonce < 0n || deadline <= 0n) {
        throw new Error("Invalid authorization amount, nonce or deadline");
    }

    return {
        payer: getAddress(input.payer),
        merchant: getAddress(input.merchant),
        token: getAddress(input.token),
        invoiceId: input.invoiceId,
        amount,
        nonce,
        deadline,
    };
}

const server = createServer(async (request, response) => {
    if (
        request.method !== "POST" ||
        request.url !== "/api/settle"
    ) {
        sendJson(response, 404, { error: "Not found" });
        return;
    }

    try {
        const body = await readBody(request);

        if (!body || typeof body !== "object") {
            throw new Error("Invalid request body");
        }

        const input = body as Record<string, unknown>;
        const authorization = parseAuthorization(input.authorization);
        const signature = input.signature;

        if (
            typeof signature !== "string" ||
            !isHexString(signature, 65)
        ) {
            throw new Error("Invalid customer signature");
        }

        if (
            authorization.token !== getAddress(serverConfig.tokenAddress)
        ) {
            throw new Error("Authorization uses an unsupported token");
        }

        const recoveredSigner = getAddress(
            verifyTypedData(
                createPaymentDomain(serverConfig),
                paymentTypes,
                authorization,
                signature,
            ),
        );

        if (recoveredSigner !== authorization.payer) {
            throw new Error("Signature does not match the payment customer");
        }

        const receipt = await relayPayment(
            authorization,
            signature,
        );

        sendJson(response, 200, {
            transactionHash: receipt.hash,
        });
    } catch (error) {
        sendJson(response, 400, {
            error: error instanceof Error
                ? error.message
                : "Payment relay failed",
        });
    }
});

const host = process.env.API_HOST;
const port = Number(process.env.API_PORT);

if (!host || !Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid API_HOST or API_PORT configuration");
}

server.listen(port, host, () => {
    console.log(`PayLink relay API listening on ${host}:${port}`);
});